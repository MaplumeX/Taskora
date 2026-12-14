import { describe, expect, it } from 'vitest';
import { openEngine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';
import { isTaskBlocked, Start } from '@taskora/shared';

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
});
