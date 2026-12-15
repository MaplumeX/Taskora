import { describe, expect, it } from 'vitest';
import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

import {
  buildProjectGraphModel,
  computeAutoLayoutPositions,
  computeChainHighlight,
  externalNodeId,
  resolveGraphNodePositions,
  suggestSuccessorPosition,
} from './projectGraphLayout';

function makeTask(overrides: Partial<TaskResponseDto> & { id: string; title: string }): TaskResponseDto {
  return {
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    position: 'a0',
    projectId: 'proj-1',
    headingId: null,
    areaId: null,
    blockedByIds: [],
    blockedBy: [],
    blocks: [],
    graphPosition: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

describe('projectGraphLayout', () => {
  it('builds intra-project edges, active 1-hop external bridges, and isolated task sets', () => {
    const t1 = makeTask({
      id: 't1',
      title: 'Spec',
      position: 'a0',
      blockedByIds: ['ext-up', 'ext-done'],
      blockedBy: [
        {
          id: 'ext-up',
          title: 'Upstream External',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-other',
          areaId: null,
        },
        {
          id: 'ext-done',
          title: 'Settled External',
          status: TaskStatus.COMPLETED,
          trashedAt: null,
          projectId: 'proj-other',
          areaId: null,
        },
      ],
    });
    const t2 = makeTask({
      id: 't2',
      title: 'Build',
      position: 'a1',
      blockedByIds: ['t1'],
      blockedBy: [
        {
          id: 't1',
          title: 'Spec',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-1',
          areaId: null,
        },
      ],
      blocks: [
        {
          id: 'ext-down',
          title: 'Downstream Launch',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-launch',
          areaId: null,
        },
      ],
    });
    const t3 = makeTask({ id: 't3', title: 'Unlinked Note', position: 'a2' });

    const model = buildProjectGraphModel([t1, t2, t3], {
      projectTitles: new Map([
        ['proj-other', 'Research'],
        ['proj-launch', 'Launch'],
      ]),
    });

    expect(model.projectTasks.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(model.externalNodes.map((n) => n.taskId)).toEqual(['ext-down', 'ext-up']);
    expect(model.externalNodes.find((n) => n.taskId === 'ext-up')?.projectTitle).toBe('Research');
    expect(model.edges).toHaveLength(3);
    expect(model.connectedTaskIds).toEqual(new Set(['t1', 't2']));
    expect(model.isolatedTaskIds).toEqual(new Set(['t3']));
  });

  it('computes deterministic LR and TB auto-layout with isolated tasks placed neatly below', () => {
    const t1 = makeTask({ id: 't1', title: 'First', position: 'a0' });
    const t2 = makeTask({ id: 't2', title: 'Second', position: 'a1', blockedByIds: ['t1'] });
    const t3 = makeTask({ id: 't3', title: 'Isolated', position: 'a2' });
    const model = buildProjectGraphModel([t1, t2, t3]);

    const lr = computeAutoLayoutPositions(model, 'LR');
    expect(lr.get('t1')!.x).toBeLessThan(lr.get('t2')!.x);
    expect(lr.get('t3')!.y).toBeGreaterThan(Math.max(lr.get('t1')!.y, lr.get('t2')!.y));

    const tb = computeAutoLayoutPositions(model, 'TB');
    expect(tb.get('t1')!.y).toBeLessThan(tb.get('t2')!.y);
    expect(tb.get('t3')!.y).toBeGreaterThan(tb.get('t2')!.y);
  });

  it('preserves persisted positions and incrementally places unpositioned tasks and external bridges without overlap', () => {
    const t1 = makeTask({
      id: 't1',
      title: 'Anchored',
      position: 'a0',
      graphPosition: { x: 100, y: 120 },
      blockedBy: [
        {
          id: 'ext-1',
          title: 'External Predecessor',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-ext',
          areaId: null,
        },
      ],
    });
    const t2 = makeTask({
      id: 't2',
      title: 'New Successor',
      position: 'a1',
      blockedByIds: ['t1'],
      graphPosition: null,
    });
    const model = buildProjectGraphModel([t1, t2]);
    const { positions, unpositionedTaskIds } = resolveGraphNodePositions(model, 'LR');

    expect(unpositionedTaskIds).toEqual(['t2']);
    expect(positions.get('t1')).toEqual({ x: 100, y: 120 });
    expect(positions.get('t2')!.x).toBeGreaterThan(positions.get('t1')!.x);
    expect(positions.get(externalNodeId('ext-1'))!.x).toBeLessThan(positions.get('t1')!.x);
  });

  it('computes full upstream and downstream chain highlight and guards cycles', () => {
    const t1 = makeTask({ id: 't1', title: 'A' });
    const t2 = makeTask({ id: 't2', title: 'B', blockedByIds: ['t1'] });
    const t3 = makeTask({ id: 't3', title: 'C', blockedByIds: ['t2'] });
    const t4 = makeTask({ id: 't4', title: 'Unrelated' });
    const model = buildProjectGraphModel([t1, t2, t3, t4]);

    const chain = computeChainHighlight('t2', model.edges);
    expect(chain.nodeIds).toEqual(new Set(['t1', 't2', 't3']));
    expect(chain.edgeIds).toEqual(new Set(['t1->t2', 't2->t3']));
    expect(chain.nodeIds.has('t4')).toBe(false);
  });

  it('suggests non-overlapping successor position beside source', () => {
    const occupied = [
      { x: 0, y: 0 },
      { x: 372, y: 0 },
    ];
    const next = suggestSuccessorPosition({ x: 0, y: 0 }, occupied, 'LR');
    expect(next.x).toBe(372);
    expect(next.y).toBeGreaterThan(0);
  });
});
