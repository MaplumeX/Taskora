import { describe, expect, it } from 'vitest';
import { openEngine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';
import { isTaskBlocked, ProjectViewMode, Start } from '@taskora/shared';

import { createEngineAreaBackend } from './area-backend.engine';
import { createEngineProjectBackend } from './project-backend.engine';
import { createEngineTaskBackend } from './task-backend.engine';

describe('Engine task dependencies backend', () => {
  it('hydrates cross-project blockedBy/blocks, rejects local cycles, and unblocks on settle/trash', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-test',
    });
    const projects = createEngineProjectBackend({ engine });
    const areas = createEngineAreaBackend({ engine });
    const tasks = createEngineTaskBackend({ engine });

    const area = await areas.createArea({ title: 'Work' });
    const pA = await projects.createProject({ title: 'Project A', areaId: area.id });
    const pB = await projects.createProject({ title: 'Project B', areaId: area.id });

    const tA = await tasks.createTask({ title: 'Design API', projectId: pA.id, start: Start.ANYTIME });
    const tB = await tasks.createTask({
      title: 'Implement Client',
      projectId: pB.id,
      start: Start.ANYTIME,
      blockedByIds: [tA.id],
    });

    // Cross-project hydration on list & detail & feed
    const pBTasks = await tasks.getTasks({ projectId: pB.id });
    expect(pBTasks[0].blockedByIds).toEqual([tA.id]);
    expect(pBTasks[0].blockedBy?.[0]?.title).toBe('Design API');
    expect(isTaskBlocked(pBTasks[0])).toBe(true);

    const detailA = await tasks.getTask(tA.id);
    expect(detailA.blocks?.map((r) => r.id)).toEqual([tB.id]);

    // Rejects direct & self cycles locally
    await expect(tasks.updateTask(tA.id, { blockedByIds: [tB.id] })).rejects.toThrow(/cycle/i);
    await expect(tasks.updateTask(tA.id, { blockedByIds: [tA.id] })).rejects.toThrow(/itself/i);

    // Trashing predecessor unblocks while preserving link; Put Back restores blocking
    await tasks.deleteTask(tA.id);
    let refreshedB = await tasks.getTask(tB.id);
    expect(refreshedB.blockedByIds).toEqual([tA.id]);
    expect(isTaskBlocked(refreshedB)).toBe(false);

    await tasks.restoreTask(tA.id);
    refreshedB = await tasks.getTask(tB.id);
    expect(isTaskBlocked(refreshedB)).toBe(true);

    // Cancelling predecessor unblocks
    await tasks.cancelTask(tA.id);
    refreshedB = await tasks.getTask(tB.id);
    expect(isTaskBlocked(refreshedB)).toBe(false);

    // hideBlockedItems persists on Project and Area
    const updatedProject = await projects.updateProject(pB.id, { hideBlockedItems: true });
    expect(updatedProject.hideBlockedItems).toBe(true);
    const updatedArea = await areas.updateArea(area.id, { hideBlockedItems: true });
    expect(updatedArea.hideBlockedItems).toBe(true);
  });

  it('remaps intra-project dependencies and drops external ones on project duplicate', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-test-2',
    });
    const projects = createEngineProjectBackend({ engine });
    const tasks = createEngineTaskBackend({ engine });

    const external = await tasks.createTask({ title: 'External', start: Start.ANYTIME });
    const p1 = await projects.createProject({ title: 'Release' });
    const step1 = await tasks.createTask({
      title: 'Build',
      projectId: p1.id,
      blockedByIds: [external.id],
    });
    const step2 = await tasks.createTask({
      title: 'Deploy',
      projectId: p1.id,
      blockedByIds: [step1.id, external.id],
    });
    expect(step2.blockedByIds).toHaveLength(2);

    const dup = await projects.duplicateProject(p1.id);
    const dupTasks = await tasks.getTasks({ projectId: dup.id });
    const dupBuild = dupTasks.find((t) => t.title === 'Build')!;
    const dupDeploy = dupTasks.find((t) => t.title === 'Deploy')!;
    expect(dupBuild.blockedByIds).toEqual([]);
    expect(dupDeploy.blockedByIds).toEqual([dupBuild.id]);
    expect(isTaskBlocked(dupDeploy)).toBe(true);
  });

  it('persists Task.graphPosition, clears on project move, and preserves GRAPH mode + coordinates on duplicate', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-graph',
    });
    const projects = createEngineProjectBackend({ engine });
    const tasks = createEngineTaskBackend({ engine });

    const p1 = await projects.createProject({ title: 'Flow', viewMode: ProjectViewMode.GRAPH });
    const p2 = await projects.createProject({ title: 'Other' });
    expect(p1.viewMode).toBe(ProjectViewMode.GRAPH);

    const t1 = await tasks.createTask({
      title: 'Start',
      projectId: p1.id,
      graphPosition: { x: 10.4, y: 20.6 },
    });
    expect(t1.graphPosition).toEqual({ x: 10, y: 21 });

    const movedPos = await tasks.updateTask(t1.id, { graphPosition: { x: 300, y: 120 } });
    expect(movedPos.graphPosition).toEqual({ x: 300, y: 120 });

    const dup = await projects.duplicateProject(p1.id);
    expect(dup.viewMode).toBe(ProjectViewMode.GRAPH);
    const dupTasks = await tasks.getTasks({ projectId: dup.id });
    expect(dupTasks[0].graphPosition).toEqual({ x: 300, y: 120 });

    const reassigned = await tasks.updateTask(t1.id, { projectId: p2.id });
    expect(reassigned.graphPosition).toBeNull();
  });

  it('batches updateTaskGraphPositions into a single engine change notification', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-graph-batch',
    });
    const projects = createEngineProjectBackend({ engine });
    const tasks = createEngineTaskBackend({ engine });

    const p1 = await projects.createProject({ title: 'Batch Flow', viewMode: ProjectViewMode.GRAPH });
    const t1 = await tasks.createTask({ title: 'A', projectId: p1.id, graphPosition: { x: 0, y: 0 } });
    const t2 = await tasks.createTask({ title: 'B', projectId: p1.id, graphPosition: { x: 20, y: 0 } });
    const t3 = await tasks.createTask({ title: 'C', projectId: p1.id, graphPosition: { x: 40, y: 0 } });

    let changeCount = 0;
    const unsubscribe = engine.onChange(() => {
      changeCount += 1;
    });

    await tasks.updateTaskGraphPositions([
      { id: t1.id, graphPosition: { x: 0, y: 0 } }, // unchanged -> skipped
      { id: t2.id, graphPosition: { x: 300, y: 0 } },
      { id: t3.id, graphPosition: { x: 600, y: 0 } },
    ]);
    unsubscribe();

    expect(changeCount).toBe(1);
    const list = await tasks.getTasks({ projectId: p1.id });
    expect(list.find((t) => t.id === t2.id)?.graphPosition).toEqual({ x: 300, y: 0 });
    expect(list.find((t) => t.id === t3.id)?.graphPosition).toEqual({ x: 600, y: 0 });
  });
});
