import { describe, expect, it } from 'vitest';

import {
  InMemorySyncHub,
  MIN_HUB_PROTOCOL_VERSION,
  REPLICA_SCHEMA_VERSION,
  SMART_LIST_PROTOCOL,
  SMART_LIST_RESYNC_META_KEY,
  SYNC_PROTOCOL_VERSION,
  openEngine,
  readSchemaVersion,
  schemaDdl,
  type SyncTransport,
} from './index';
import { createNodeSqliteStorage } from './node';

const USER = 'user-smart-list';

describe('smart-list sync entity and migration 22 → 23', () => {
  it('bumps SYNC_PROTOCOL_VERSION to 8 while keeping MIN_HUB_PROTOCOL_VERSION at 7', () => {
    expect(SYNC_PROTOCOL_VERSION).toBe(8);
    expect(SMART_LIST_PROTOCOL).toBe(8);
    expect(MIN_HUB_PROTOCOL_VERSION).toBe(7);
    expect(REPLICA_SCHEMA_VERSION).toBe(23);
  });

  it('syncs smart-list CRUD, field-level LWW, and Delete Request across devices', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });

    const id = await a.create('smart-list', {
      title: 'Due Soon',
      icon: 'clock',
      color: 'amber',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'nextDays', days: 7 }],
      },
      showCount: true,
      position: 'a0',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    });

    await a.sync();
    await b.sync();

    const fetchedOnB = await b.get('smart-list', id);
    expect(fetchedOnB?.fields.title).toBe('Due Soon');
    expect(fetchedOnB?.fields.showCount).toBe(true);
    expect(fetchedOnB?.fields.rules).toEqual({
      type: 'group',
      combinator: 'AND',
      children: [{ type: 'condition', field: 'dueDate', op: 'nextDays', days: 7 }],
    });

    // Concurrent independent field edits merge cleanly via field-level LWW
    await a.update('smart-list', id, { title: 'Due This Week' });
    await b.update('smart-list', id, { showCount: false, icon: 'flame' });
    await a.sync();
    await b.sync();
    await a.sync();

    const mergedOnA = await a.get('smart-list', id);
    expect(mergedOnA?.fields.title).toBe('Due This Week');
    expect(mergedOnA?.fields.showCount).toBe(false);
    expect(mergedOnA?.fields.icon).toBe('flame');

    // Delete Request propagates compaction to peer device
    await b.delete('smart-list', [id]);
    await b.sync();
    await a.sync();
    expect(await a.get('smart-list', id)).toBeNull();

    await a.close();
    await b.close();
  });

  it('migrates v22 replica to v23 and bootstraps smart-lists once hub reaches protocol 8', async () => {
    let protocol = 7;
    const hub = new InMemorySyncHub({ protocolVersion: () => protocol });
    const seeder = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-seed',
      transport: hub.transportFor(USER),
    });
    const listId = await seeder.create('smart-list', {
      title: 'Overdue',
      icon: 'flag',
      color: 'pink',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
      showCount: true,
      position: 'a0',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    });
    await seeder.sync();

    // Simulate a v22 replica whose cursor already passed the smart-list change
    const storage = await createNodeSqliteStorage(':memory:');
    for (const statement of schemaDdl()) await storage.exec(statement);
    await storage.exec('DROP TABLE smart_list');
    await storage.run("INSERT INTO _engine_meta (key, value) VALUES ('syncCursor', ?)", [
      String(hub.currentSeq(USER)),
    ]);
    await storage.exec('PRAGMA user_version = 22');

    const upgraded = await openEngine({
      storage,
      deviceId: 'dev-old',
      transport: hub.transportFor(USER),
    });
    expect(await readSchemaVersion(storage)).toBe(23);
    const flag = () =>
      storage.all<{ value: string }>('SELECT value FROM _engine_meta WHERE key = ?', [
        SMART_LIST_RESYNC_META_KEY,
      ]);
    expect(await flag()).toHaveLength(1);

    // On protocol 7 hub, resync flag stays armed
    await upgraded.sync();
    expect(await flag()).toHaveLength(1);
    expect(await upgraded.get('smart-list', listId)).toBeNull();

    // Once hub upgrades to protocol 8, one-time bootstrap pulls the smart-list
    protocol = 8;
    await upgraded.sync();
    expect(await flag()).toHaveLength(0);
    const pulled = await upgraded.get('smart-list', listId);
    expect(pulled?.fields.title).toBe('Overdue');

    await seeder.close();
    await upgraded.close();
  });

  it('silently skips unknown entities in pull/bootstrap (mixed-version protocol tolerance)', async () => {
    const transport: SyncTransport = {
      push: async () => ({ acked: 0, protocolVersion: 8, minProtocolVersion: 7 }),
      pull: async () => ({
        changes: [
          {
            kind: 'entity',
            seq: 1,
            entity: 'future-unknown-entity' as never,
            id: 'u1',
            fields: { title: 'future' },
            clocks: { title: '1:0:dev-x' },
          },
        ],
        cursor: 1,
        resync: false,
        protocolVersion: 8,
        minProtocolVersion: 7,
      }),
      bootstrap: async () => ({
        snapshot: [
          {
            entity: 'future-unknown-entity' as never,
            id: 'u2',
            fields: { title: 'future-snap' },
            clocks: { title: '1:0:dev-x' },
          },
        ],
        cursor: 1,
        protocolVersion: 8,
        minProtocolVersion: 7,
      }),
    };
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-compat',
      transport,
    });
    await engine.sync();
    expect(await engine.cursor()).toBe(1);
    await engine.close();
  });
});
