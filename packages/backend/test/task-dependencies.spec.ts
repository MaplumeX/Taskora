import { describe, expect, it } from 'vitest';

import { codecFor, includeFor, serializeRow, toPrismaData } from '../src/sync/entity-codec';
import { buildImportPlan } from '../src/data-package/import-plan';

describe('task dependencies backend codec & import plan', () => {
  it('materializes task blockedByIds via TaskDependency relation and hideBlockedItems on project/area', () => {
    const taskCodec = codecFor('task');
    expect(includeFor(taskCodec)).toEqual({
      tags: { select: { tagId: true } },
      blockedBy: { select: { dependsOnTaskId: true } },
    });

    const created = toPrismaData(
      taskCodec,
      { blockedByIds: ['t-b', 't-a', 't-b'] },
      ['blockedByIds'],
      'create',
    );
    expect(created.blockedBy).toEqual({
      create: [{ dependsOnTaskId: 't-b' }, { dependsOnTaskId: 't-a' }],
    });

    const updated = toPrismaData(taskCodec, { blockedByIds: ['t-a'] }, ['blockedByIds'], 'update');
    expect(updated.blockedBy).toEqual({
      deleteMany: {},
      create: [{ dependsOnTaskId: 't-a' }],
    });

    const serialized = serializeRow(taskCodec, {
      id: 't-1',
      title: 'T',
      notes: null,
      scheduledDate: null,
      dueDate: null,
      reminderTime: null,
      repeatRule: null,
      repeatSourceId: null,
      occurrenceDate: null,
      start: 'ANYTIME',
      status: 'ACTIVE',
      settledAt: null,
      trashedAt: null,
      position: 'a0',
      projectId: null,
      headingId: null,
      areaId: null,
      tags: [],
      blockedBy: [{ dependsOnTaskId: 't-z' }, { dependsOnTaskId: 't-a' }],
      createdAt: new Date('2026-12-14T00:00:00.000Z'),
      updatedAt: new Date('2026-12-14T00:00:00.000Z'),
      fieldClocks: {},
    });
    expect(serialized.fields.blockedByIds).toEqual(['t-a', 't-z']);

    const projectData = toPrismaData(
      codecFor('project'),
      { hideBlockedItems: true },
      ['hideBlockedItems'],
      'update',
    );
    expect(projectData.hideBlockedItems).toBe(true);

    const areaData = toPrismaData(
      codecFor('area'),
      { hideBlockedItems: true },
      ['hideBlockedItems'],
      'update',
    );
    expect(areaData.hideBlockedItems).toBe(true);
  });

  it('topologically orders tasks and remaps blockedByIds in Data Package import plan', () => {
    let seq = 0;
    const plan = buildImportPlan(
      {
        data: {
          entities: {
            task: [
              {
                id: 'old-2',
                fields: { title: 'Second', blockedByIds: ['old-1', 'missing-task'] },
              },
              {
                id: 'old-1',
                fields: { title: 'First', blockedByIds: [] },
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

    const taskWrites = plan.writes.filter((w) => w.entity === 'task');
    expect(taskWrites.map((w) => w.fields.title)).toEqual(['First', 'Second']);
    expect(taskWrites[0].fields.blockedByIds).toEqual([]);
    expect(taskWrites[1].fields.blockedByIds).toEqual([taskWrites[0].id]);
  });
});
