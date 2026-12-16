import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';

import { buildImportPlan } from '../src/data-package/import-plan';
import { codecFor, toPrismaData, wireViewOfRow } from '../src/sync/entity-codec';
import { SmartListsService } from '../src/smart-lists/smart-lists.service';

describe('SmartListsService', () => {
  const now = new Date('2026-12-16T10:00:00.000Z');

  function createService(overrides?: {
    smartListRows?: Array<Record<string, unknown>>;
    tasks?: Array<Record<string, unknown>>;
    projects?: Array<Record<string, unknown>>;
    areas?: Array<Record<string, unknown>>;
    tags?: Array<Record<string, unknown>>;
    preferences?: Record<string, unknown>;
  }) {
    const writes: Array<{ entity: string; id: string; fields: Record<string, unknown> }> = [];
    const deletes: Array<{ entity: string; ids: string[] }> = [];
    const smartListMap = new Map<string, Record<string, unknown>>();
    for (const row of overrides?.smartListRows ?? []) {
      smartListMap.set(row.id as string, row);
    }

    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          preferences: overrides?.preferences ?? {
            timeZone: 'UTC',
            features: { taskDependencies: true, smartLists: true },
          },
        }),
      },
      smartList: {
        findMany: vi
          .fn()
          .mockImplementation(async (args?: { where?: { id?: { in?: string[] } } }) => {
            const all = [...smartListMap.values()];
            const ids = args?.where?.id?.in;
            return ids ? all.filter((r) => ids.includes(r.id as string)) : all;
          }),
        findFirst: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { id: string } }) =>
            smartListMap.get(where.id) ?? null,
          ),
        findUniqueOrThrow: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { id: string } }) => {
            const found = smartListMap.get(where.id);
            if (!found) throw new Error('not found');
            return found;
          }),
      },
      task: {
        findMany: vi.fn().mockResolvedValue(overrides?.tasks ?? []),
      },
      project: {
        findMany: vi.fn().mockResolvedValue(overrides?.projects ?? []),
      },
      area: {
        findMany: vi.fn().mockResolvedValue(overrides?.areas ?? []),
      },
      tag: {
        findMany: vi.fn().mockResolvedValue(overrides?.tags ?? []),
      },
    };

    const hub = {
      writeAsHub: vi.fn().mockImplementation(async (_userId, fn) => {
        const tx = {
          ...prisma,
          $queryRawUnsafe: vi.fn().mockResolvedValue([]),
        };
        const batch = {
          tx,
          write: async (entity: string, id: string, fields: Record<string, unknown>) => {
            writes.push({ entity, id, fields });
            const prev = smartListMap.get(id) ?? {
              id,
              userId: 'u1',
              title: '',
              icon: 'sparkles',
              color: 'blue',
              rules: '{"type":"group","combinator":"AND","children":[]}',
              showCount: true,
              position: 'a0',
              createdAt: now,
              updatedAt: now,
            };
            smartListMap.set(id, {
              ...prev,
              ...fields,
              rules:
                fields.rules !== undefined
                  ? JSON.stringify(fields.rules)
                  : (prev.rules as string),
              updatedAt: now,
            });
          },
          delete: async (entity: string, ids: string[]) => {
            deletes.push({ entity, ids });
            for (const id of ids) smartListMap.delete(id);
          },
        };
        return fn(batch);
      }),
    };

    return {
      service: new SmartListsService(prisma as never, hub as never),
      writes,
      deletes,
    };
  }

  it('creates, updates, reorders, and removes a smart list through SyncHubService', async () => {
    const { service, writes, deletes } = createService();
    const created = await service.create('u1', {
      title: '  Focus  ',
      icon: 'flame',
      color: 'amber',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
    });
    expect(created.title).toBe('Focus');
    expect(created.icon).toBe('flame');
    expect(writes[0]?.entity).toBe('smart-list');

    const updated = await service.update('u1', created.id, { showCount: false });
    expect(updated.showCount).toBe(false);

    await expect(service.reorder('u1', [created.id])).resolves.toBeUndefined();
    await expect(service.reorder('u1', ['missing'])).rejects.toThrow(NotFoundException);

    await service.remove('u1', created.id);
    expect(deletes).toEqual([{ entity: 'smart-list', ids: [created.id] }]);
  });

  it('rejects malformed rules with 400 BadRequestException', async () => {
    const { service } = createService();
    await expect(
      service.create('u1', {
        title: 'Bad',
        rules: { type: 'group', combinator: 'XOR', children: [] } as never,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('evaluates and sorts tasks identically to @taskora/shared', async () => {
    const { service } = createService({
      smartListRows: [
        {
          id: 'sl-1',
          userId: 'u1',
          title: 'Urgent Work',
          icon: 'clock',
          color: 'amber',
          rules: JSON.stringify({
            type: 'group',
            combinator: 'AND',
            children: [
              { type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['tag-work'] },
              { type: 'condition', field: 'dependency', op: 'unblocked' },
            ],
          }),
          showCount: true,
          position: 'a0',
          createdAt: now,
          updatedAt: now,
        },
      ],
      areas: [{ id: 'area-1', title: 'Work', position: 'a0', tags: [{ tagId: 'tag-work' }] }],
      projects: [
        {
          id: 'proj-1',
          title: 'Q4',
          areaId: 'area-1',
          status: ProjectStatus.ACTIVE,
          trashedAt: null,
          start: Start.ANYTIME,
          scheduledDate: null,
          position: 'a0',
          tags: [],
        },
      ],
      tags: [{ id: 'tag-work', parentId: null }],
      tasks: [
        {
          id: 't1',
          title: 'Unblocked task',
          notes: null,
          start: Start.ANYTIME,
          status: TaskStatus.ACTIVE,
          settledAt: null,
          trashedAt: null,
          scheduledDate: null,
          dueDate: new Date('2026-12-18T00:00:00.000Z'),
          reminderTime: null,
          repeatRule: null,
          graphPosition: null,
          projectId: 'proj-1',
          areaId: null,
          position: 'a0',
          createdAt: now,
          updatedAt: now,
          tags: [],
          subtasks: [],
          attachments: [],
          blockedBy: [],
          blocks: [],
        },
        {
          id: 't2',
          title: 'Blocked task',
          notes: null,
          start: Start.ANYTIME,
          status: TaskStatus.ACTIVE,
          settledAt: null,
          trashedAt: null,
          scheduledDate: null,
          dueDate: new Date('2026-12-17T00:00:00.000Z'),
          reminderTime: null,
          repeatRule: null,
          graphPosition: null,
          projectId: 'proj-1',
          areaId: null,
          position: 'a1',
          createdAt: now,
          updatedAt: now,
          tags: [],
          subtasks: [],
          attachments: [],
          blockedBy: [
            {
              dependsOnTaskId: 't1',
              dependsOnTask: {
                id: 't1',
                title: 'Unblocked task',
                status: TaskStatus.ACTIVE,
                trashedAt: null,
                projectId: 'proj-1',
                areaId: null,
              },
            },
          ],
          blocks: [],
        },
      ],
    });

    const result = await service.findTasks('u1', 'sl-1', now);
    expect(result.map((t) => t.id)).toEqual(['t1']);
  });

  it('encodes/decodes smart-list via entity-codec and remaps rule IDs in Data Package import', () => {
    const codec = codecFor('smart-list');
    const wireFields = {
      title: 'Work',
      icon: 'sparkles',
      color: 'blue',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
      showCount: true,
      position: 'a0',
    };
    const prismaData = toPrismaData(codec, wireFields, Object.keys(wireFields), 'create');
    expect(typeof prismaData.rules).toBe('string');
    expect(prismaData.showCount).toBe(true);

    const wire = wireViewOfRow(codec, {
      id: 'sl-1',
      title: 'Work',
      icon: 'sparkles',
      color: 'blue',
      rules: prismaData.rules,
      showCount: true,
      position: 'a0',
      createdAt: now,
      updatedAt: now,
    });
    expect(wire.rules).toEqual({
      type: 'group',
      combinator: 'AND',
      children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
    });

    let seq = 0;
    const plan = buildImportPlan(
      {
        data: {
          entities: {
            tag: [{ id: 'old-tag', fields: { title: 'Work', color: '#3B82F6', parentId: null } }],
            area: [{ id: 'old-area', fields: { title: 'Office' } }],
            project: [{ id: 'old-proj', fields: { title: 'Launch', areaId: 'old-area' } }],
            'smart-list': [
              {
                id: 'old-sl',
                fields: {
                  title: 'Imported Smart List',
                  icon: 'sparkles',
                  color: 'blue',
                  rules: {
                    type: 'group',
                    combinator: 'AND',
                    children: [
                      { type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['old-tag'] },
                      { type: 'condition', field: 'container', op: 'inArea', areaIds: ['old-area'] },
                      {
                        type: 'condition',
                        field: 'container',
                        op: 'inProject',
                        projectIds: ['old-proj', 'missing-proj'],
                      },
                    ],
                  },
                  showCount: true,
                },
              },
            ],
          },
          preferences: null,
          calendarSubscriptions: [],
        },
        blobHashes: new Set(),
      },
      {
        tags: [],
        lastPositions: {},
        blobHashes: new Set(),
        calendarUrls: new Set(),
      },
      () => `new-${++seq}`,
    );

    const slWrite = plan.writes.find((w) => w.entity === 'smart-list');
    expect(slWrite).toBeDefined();
    expect(slWrite!.fields.rules).toEqual({
      type: 'group',
      combinator: 'AND',
      children: [
        { type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['new-1'] },
        { type: 'condition', field: 'container', op: 'inArea', areaIds: ['new-2'] },
        {
          type: 'condition',
          field: 'container',
          op: 'inProject',
          projectIds: ['new-3', 'missing-proj'],
        },
      ],
    });
    expect(plan.stats.created['smart-list']).toBe(1);
  });
});
