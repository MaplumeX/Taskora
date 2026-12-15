import { describe, expect, it } from 'vitest';
import {
  normalizeTaskGraphPosition,
  ProjectViewMode,
  Start,
  TaskStatus,
} from '@taskora/shared';

import {
  blockedByCreatesCycle,
  copyProjectContents,
  InMemorySyncHub,
  openEngine,
  planProjectDuplicate,
  planRepeatInstance,
  planRepeatProjectInstance,
  planSequentialChain,
  planTaskCreate,
  planTaskDuplicate,
  planTaskUpdate,
  remapProjectBlockedByIds,
  repairEntity,
  REPLICA_SCHEMA_VERSION,
  resolveProjectViewMode,
  stripCycleDependencies,
  topologicalTaskOrder,
} from '../index';
import { createNodeSqliteStorage } from '../node';

describe('task dependencies domain & sync invariants', () => {
  it('detects direct, transitive, and self cycles while allowing diamond DAGs', () => {
    const graph: Record<string, string[]> = {
      a: [],
      b: ['a'],
      c: ['a'],
      d: ['b', 'c'],
    };
    const probe = (id: string) => graph[id];

    expect(blockedByCreatesCycle('a', ['a'], probe)).toBe(true);
    expect(blockedByCreatesCycle('a', ['b'], probe)).toBe(true);
    expect(blockedByCreatesCycle('a', ['d'], probe)).toBe(true);
    expect(blockedByCreatesCycle('e', ['b', 'c', 'd'], probe)).toBe(false);
    expect(blockedByCreatesCycle('d', ['a', 'b', 'c'], probe)).toBe(false);
  });

  it('strips only cycle-forming edges while keeping valid predecessors', () => {
    const graph: Record<string, string[]> = {
      a: ['x'],
      b: ['a'],
      c: [],
    };
    const cleaned = stripCycleDependencies('a', ['b', 'c', 'a', 'c'], (id) => graph[id]);
    expect(cleaned).toEqual(['c']);
  });

  it('repairEntity strips cycle edges from task blockedByIds', () => {
    const fixes = repairEntity(
      'task',
      { blockedByIds: ['b', 'c', 'a'] },
      { taskBlockedBy: (id) => (id === 'b' ? ['a'] : []) },
      'a',
    );
    expect(fixes).toEqual({ blockedByIds: ['c'] });
  });

  it('topologicalTaskOrder puts predecessors before successors and tolerates cycles', () => {
    const ordered = topologicalTaskOrder([
      { id: 't3', blockedByIds: ['t2'] },
      { id: 't2', blockedByIds: ['t1'] },
      { id: 't1', blockedByIds: [] },
    ]);
    expect(ordered.map((t) => t.id)).toEqual(['t1', 't2', 't3']);

    const cyclic = topologicalTaskOrder([
      { id: 'x', blockedByIds: ['y'] },
      { id: 'y', blockedByIds: ['x'] },
    ]);
    expect(cyclic.map((t) => t.id).sort()).toEqual(['x', 'y']);
  });

  it('planSequentialChain chains tasks minimally and throws on reverse cycle', () => {
    const patches = planSequentialChain(
      [
        { id: 't1', blockedByIds: [] },
        { id: 't2', blockedByIds: [] },
        { id: 't3', blockedByIds: ['t2'] },
      ],
      (id) => (id === 't3' ? ['t2'] : []),
    );
    expect(patches).toEqual([{ id: 't2', blockedByIds: ['t1'] }]);

    expect(() =>
      planSequentialChain(
        [
          { id: 't1', blockedByIds: ['t2'] },
          { id: 't2', blockedByIds: [] },
        ],
        (id) => (id === 't1' ? ['t2'] : []),
      ),
    ).toThrow(/cycle/i);
  });

  it('remaps intra-project dependencies on copyProjectContents and clears on single-task duplicate/repeat', () => {
    const map = new Map([
      ['old-1', 'new-1'],
      ['old-2', 'new-2'],
    ]);
    expect(remapProjectBlockedByIds(['old-1', 'external-x', 'old-2'], map, 'new-2')).toEqual([
      'new-1',
    ]);

    const zones = { timeZone: 'Asia/Shanghai', legacyDateTimeZone: 'Asia/Shanghai' };
    const copy = copyProjectContents(
      'proj-copy',
      {
        headings: [],
        subtasks: [],
        tasks: [
          {
            id: 't1',
            title: 'First',
            notes: null,
            start: Start.ANYTIME,
            scheduledDate: null,
            dueDate: null,
            reminderTime: null,
            repeatRule: null,
            repeatSourceId: null,
            trashedAt: null,
            headingId: null,
            areaId: null,
            tagIds: [],
            blockedByIds: ['outside-task'],
            position: 'a0',
          },
          {
            id: 't2',
            title: 'Second',
            notes: null,
            start: Start.ANYTIME,
            scheduledDate: null,
            dueDate: null,
            reminderTime: null,
            repeatRule: null,
            repeatSourceId: null,
            trashedAt: null,
            headingId: null,
            areaId: null,
            tagIds: [],
            blockedByIds: ['t1', 'outside-task'],
            position: 'a1',
          },
        ],
      },
      0,
      zones,
    );
    expect(copy.tasks[0].blockedByIds).toEqual([]);
    expect(copy.tasks[1].blockedByIds).toEqual([copy.tasks[0].id]);

    const dup = planTaskDuplicate(
      {
        title: 'Task',
        notes: null,
        start: Start.ANYTIME,
        scheduledDate: null,
        dueDate: null,
        reminderTime: null,
        repeatRule: null,
        projectId: null,
        headingId: null,
        areaId: null,
        tagIds: [],
      },
      [],
      [],
      zones,
    );
    expect(dup.task.blockedByIds).toEqual([]);

    const rep = planRepeatInstance(
      {
        id: 'r1',
        title: 'Repeat',
        notes: null,
        scheduledDate: '2026-12-14',
        dueDate: null,
        reminderTime: null,
        repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
        projectId: null,
        headingId: null,
        areaId: null,
        tagIds: [],
      },
      [],
      null,
      zones,
      [],
    );
    expect(rep?.task.blockedByIds).toEqual([]);
  });

  it('strips compacted task ids from blockedByIds locally and breaks concurrent cycles on hub', async () => {
    expect(REPLICA_SCHEMA_VERSION).toBeGreaterThanOrEqual(20);
    const offline = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-1',
    });
    const t1 = await offline.create('task', { title: 'Predecessor', status: TaskStatus.ACTIVE });
    const t2 = await offline.create('task', {
      title: 'Successor',
      status: TaskStatus.ACTIVE,
      blockedByIds: [t1, t1],
    });
    expect((await offline.get('task', t2))?.fields.blockedByIds).toEqual([t1]);

    await offline.delete('task', [t1]);
    expect((await offline.get('task', t2))?.fields.blockedByIds).toEqual([]);

    // Concurrent cycle across two devices converges cleanly on hub
    const hub = new InMemorySyncHub();
    const engineA = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      transport: hub.transportFor('u1'),
      deviceId: 'dev-a',
    });
    const engineB = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      transport: hub.transportFor('u1'),
      deviceId: 'dev-b',
    });

    const aId = await engineA.create('task', { title: 'A', status: TaskStatus.ACTIVE });
    const bId = await engineA.create('task', { title: 'B', status: TaskStatus.ACTIVE });
    await engineA.sync();
    await engineB.sync();

    // Offline concurrent cycle: A depends on B on device A, B depends on A on device B
    await engineA.update('task', aId, { blockedByIds: [bId] });
    await engineB.update('task', bId, { blockedByIds: [aId] });

    await engineA.sync();
    await engineB.sync();
    await engineA.sync();

    const finalA = (await engineA.get('task', aId))?.fields.blockedByIds as string[];
    const finalB = (await engineA.get('task', bId))?.fields.blockedByIds as string[];
    const finalAOnB = (await engineB.get('task', aId))?.fields.blockedByIds as string[];
    const finalBOnB = (await engineB.get('task', bId))?.fields.blockedByIds as string[];

    // Both devices converge identically and no cycle remains
    expect(finalA).toEqual(finalAOnB);
    expect(finalB).toEqual(finalBOnB);
    expect(finalA.includes(bId) && finalB.includes(aId)).toBe(false);
  });

  it('normalizes graphPosition, clears on project change/repair, and preserves on project duplicate/repeat', () => {
    expect(normalizeTaskGraphPosition({ x: 12.6, y: -0.2 })).toEqual({ x: 13, y: 0 });
    expect(normalizeTaskGraphPosition({ x: Number.NaN, y: 10 })).toBeNull();
    expect(normalizeTaskGraphPosition('bad')).toBeNull();

    expect(resolveProjectViewMode(ProjectViewMode.GRAPH)).toBe(ProjectViewMode.GRAPH);
    expect(resolveProjectViewMode(ProjectViewMode.BOARD)).toBe(ProjectViewMode.BOARD);
    expect(resolveProjectViewMode('UNKNOWN')).toBe(ProjectViewMode.LIST);

    const zones = { timeZone: 'Asia/Shanghai', legacyDateTimeZone: 'Asia/Shanghai' };
    const createdInProject = planTaskCreate(
      { title: 'Node', projectId: 'p1', graphPosition: { x: 40.4, y: 80.7 } },
      zones,
    );
    expect(createdInProject.graphPosition).toEqual({ x: 40, y: 81 });

    const createdNoProject = planTaskCreate(
      { title: 'Inbox Node', graphPosition: { x: 40, y: 80 } },
      zones,
    );
    expect(createdNoProject.graphPosition).toBeNull();

    const movedProject = planTaskUpdate(
      {
        start: Start.ANYTIME,
        scheduledDate: null,
        projectId: 'p1',
        areaId: null,
        headingId: null,
        graphPosition: { x: 40, y: 81 },
      },
      { projectId: 'p2' },
      zones,
    );
    expect(movedProject.graphPosition).toBeNull();

    expect(
      repairEntity('task', { projectId: null, graphPosition: { x: 10, y: 20 } }),
    ).toEqual({ graphPosition: null });
    expect(
      repairEntity('task', { projectId: 'p1', graphPosition: { x: 10.6, y: -0.4 } }),
    ).toEqual({ graphPosition: { x: 11, y: 0 } });

    const reviewCtx = {
      today: '2026-12-14',
      defaults: {
        project: { unit: 'week' as const, count: 1 },
        area: { unit: 'month' as const, count: 1 },
      },
    };
    const dupProj = planProjectDuplicate(
      {
        title: 'Graph Proj',
        notes: null,
        start: Start.ANYTIME,
        scheduledDate: null,
        dueDate: null,
        repeatRule: null,
        reviewInterval: null,
        viewMode: ProjectViewMode.GRAPH,
        areaId: null,
        tagIds: [],
      },
      zones,
      reviewCtx,
    );
    expect(dupProj.project.viewMode).toBe(ProjectViewMode.GRAPH);

    const repProj = planRepeatProjectInstance(
      {
        id: 'p1',
        title: 'Recurring Graph Proj',
        notes: null,
        scheduledDate: '2026-12-14',
        dueDate: null,
        repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
        reviewInterval: null,
        viewMode: ProjectViewMode.GRAPH,
        areaId: null,
        tagIds: [],
      },
      null,
      zones,
      reviewCtx,
    );
    expect(repProj?.project.viewMode).toBe(ProjectViewMode.GRAPH);

    const copied = dupProj.copyFor('p-copy', {
      headings: [],
      subtasks: [],
      tasks: [
        {
          id: 't1',
          title: 'First',
          notes: null,
          start: Start.ANYTIME,
          scheduledDate: null,
          dueDate: null,
          reminderTime: null,
          repeatRule: null,
          repeatSourceId: null,
          trashedAt: null,
          headingId: null,
          areaId: null,
          tagIds: [],
          blockedByIds: [],
          graphPosition: { x: 100.2, y: 200.8 },
          position: 'a0',
        },
      ],
    });
    expect(copied.tasks[0].graphPosition).toEqual({ x: 100, y: 201 });
  });
});
