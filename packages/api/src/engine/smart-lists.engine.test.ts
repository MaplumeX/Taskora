import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemorySyncHub, openEngine, type Engine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';
import { Start, TaskStatus } from '@taskora/shared';

import { usePreferencesStore } from '../stores/preferences.store';
import { createEngineSmartListBackend } from './smart-list-backend.engine';

describe('createEngineSmartListBackend', () => {
  const fixedNow = () => new Date('2026-12-16T10:00:00.000Z');
  let engine: Engine;
  let smartLists: ReturnType<typeof createEngineSmartListBackend>;

  beforeEach(async () => {
    usePreferencesStore.setState({
      timeZone: 'UTC',
      legacyDateTimeZone: 'UTC',
      features: { smartLists: true, taskDependencies: true },
    });
    const hub = new InMemorySyncHub();
    engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-sl-test',
      transport: hub.transportFor('u1'),
    });
    smartLists = createEngineSmartListBackend({ engine, now: fixedNow });
  });

  afterEach(async () => {
    await engine.close();
  });

  it('creates, updates, reorders, evaluates tasks, batch-counts, previews, and deletes locally', async () => {
    const tagId = await engine.create('tag', {
      title: 'Work',
      color: '#3B82F6',
      parentId: null,
      position: 'a0',
    });
    const t1 = await engine.create('task', {
      title: 'Overdue work',
      start: Start.ANYTIME,
      status: TaskStatus.ACTIVE,
      dueDate: '2026-12-15T00:00:00.000Z',
      tagIds: [tagId],
      position: 'a0',
    });
    const t2 = await engine.create('task', {
      title: 'Blocked work',
      start: Start.ANYTIME,
      status: TaskStatus.ACTIVE,
      dueDate: '2026-12-14T00:00:00.000Z',
      tagIds: [tagId],
      blockedByIds: [t1],
      position: 'a1',
    });
    await engine.create('subtask', {
      title: 'Open step',
      status: TaskStatus.ACTIVE,
      taskId: t1,
      position: 'a0',
    });

    const listA = await smartLists.createSmartList({
      title: 'Actionable Overdue',
      icon: 'flame',
      color: 'amber',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [
          { type: 'condition', field: 'dueDate', op: 'overdue' },
          { type: 'condition', field: 'dependency', op: 'unblocked' },
          { type: 'condition', field: 'attribute', op: 'hasIncompleteSubtasks' },
        ],
      },
    });
    const listB = await smartLists.createSmartList({
      title: 'All Work',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: [tagId] }],
      },
      showCount: false,
    });

    const tasksA = await smartLists.getSmartListTasks(listA.id);
    expect(tasksA.map((t) => t.id)).toEqual([t1]);

    // Batch count only computes showCount=true lists by default
    const counts = await smartLists.getSmartListCounts!();
    expect(counts).toEqual({ [listA.id]: 1 });

    // Live draft preview works for unsaved rules
    const previewCount = await smartLists.countSmartListDraft!({
      type: 'group',
      combinator: 'AND',
      children: [{ type: 'condition', field: 'dependency', op: 'blocked' }],
    });
    expect(previewCount).toBe(1);

    // Reorder persists fractional positions
    await smartLists.reorderSmartLists([listB.id, listA.id]);
    const reordered = await smartLists.getSmartLists();
    expect(reordered.map((l) => l.id)).toEqual([listB.id, listA.id]);

    // Update & delete
    const updated = await smartLists.updateSmartList(listB.id, { title: 'Work Tagged', showCount: true });
    expect(updated.title).toBe('Work Tagged');
    expect(updated.showCount).toBe(true);
    expect(await smartLists.getSmartListCounts!()).toEqual({ [listA.id]: 1, [listB.id]: 2 });

    await smartLists.deleteSmartList(listA.id);
    const remaining = await smartLists.getSmartLists();
    expect(remaining.map((l) => l.id)).toEqual([listB.id]);

    // Deleting smart-list never deletes tasks
    expect(await engine.get('task', t1)).not.toBeNull();
    expect(await engine.get('task', t2)).not.toBeNull();
  });
});
