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

  it('encodes and decodes task graphPosition and ProjectViewMode.GRAPH via entity-codec and Data Package', () => {
    const taskCodec = codecFor('task');
    const created = toPrismaData(
      taskCodec,
      { graphPosition: { x: 120.4, y: -35.8 } },
      ['graphPosition'],
      'create',
    );
    expect(created.graphPosition).toBe(JSON.stringify({ x: 120, y: -36 }));

    const invalid = toPrismaData(
      taskCodec,
      { graphPosition: { x: 'bad', y: 10 } },
      ['graphPosition'],
      'update',
    );
    expect(invalid.graphPosition).toBeNull();

    const serialized = serializeRow(taskCodec, {
      id: 't-graph',
      title: 'Node',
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
      projectId: 'p-1',
      headingId: null,
      areaId: null,
      tags: [],
      blockedBy: [],
      graphPosition: '{"x":120,"y":-36}',
      createdAt: new Date('2026-12-14T00:00:00.000Z'),
      updatedAt: new Date('2026-12-14T00:00:00.000Z'),
      fieldClocks: {},
    });
    expect(serialized.fields.graphPosition).toEqual({ x: 120, y: -36 });

    const projectGraph = toPrismaData(
      codecFor('project'),
      { viewMode: 'GRAPH' },
      ['viewMode'],
      'update',
    );
    expect(projectGraph.viewMode).toBe('GRAPH');

    let seq = 0;
    const importPlan = buildImportPlan(
      {
        data: {
          entities: {
            project: [{ id: 'p-old', fields: { title: 'P', viewMode: 'GRAPH' } }],
            task: [
              {
                id: 't-old',
                fields: {
                  title: 'Node',
                  projectId: 'p-old',
                  graphPosition: { x: 42, y: 84 },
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
      () => `id-${++seq}`,
    );
    const projectWrite = importPlan.writes.find((w) => w.entity === 'project');
    const taskWrite = importPlan.writes.find((w) => w.entity === 'task');
    expect(projectWrite?.fields.viewMode).toBe('GRAPH');
    expect(taskWrite?.fields.graphPosition).toEqual({ x: 42, y: 84 });
  });
});
