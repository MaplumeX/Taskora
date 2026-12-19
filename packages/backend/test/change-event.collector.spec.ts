import type { PrismaClient } from '@prisma/client';
import type { ChangeEvent } from '@taskora/shared';
import { describe, expect, it, vi } from 'vitest';

import { ChangeEventCollector } from '../src/events/change-event.collector';
import { ChangeEventHub } from '../src/events/change-event-hub.service';

describe('ChangeEventCollector', () => {
  it('includes taskTotalCount and taskCompletedCount in project updated events', async () => {
    const hub = new ChangeEventHub();
    const collector = new ChangeEventCollector(hub);
    const userId = 'u1';
    const projectId = 'p1';
    const seen: ChangeEvent[] = [];
    hub.subscribe(userId, undefined, (event) => seen.push(event));

    const projectFindUnique = vi.fn().mockResolvedValue({
      id: projectId,
      userId,
      title: 'Roadmap',
      viewMode: 'BOARD',
      repeatRule: null,
      reviewInterval: null,
      tags: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const taskFindMany = vi.fn().mockResolvedValue([
      { projectId, status: 'ACTIVE', trashedAt: null },
      { projectId, status: 'COMPLETED', trashedAt: null },
      { projectId, status: 'CANCELLED', trashedAt: null },
      { projectId, status: 'COMPLETED', trashedAt: new Date('2026-01-02T00:00:00.000Z') },
    ]);
    const mockPrisma = {
      project: { findUnique: projectFindUnique },
      task: { findMany: taskFindMany },
    } as unknown as PrismaClient;

    const ext = collector.attach(mockPrisma) as {
      query: {
        project: {
          $allOperations: (params: {
            operation: string;
            args: Record<string, unknown>;
            query: (args: Record<string, unknown>) => Promise<unknown>;
          }) => Promise<unknown>;
        };
      };
    };

    await ext.query.project.$allOperations({
      operation: 'update',
      args: { where: { id: projectId }, data: { viewMode: 'BOARD' } },
      query: async () => ({ id: projectId }),
    });
    await collector.flush();

    expect(taskFindMany).toHaveBeenCalledWith({
      where: { userId, projectId: { in: [projectId] }, trashedAt: null },
      select: { projectId: true, status: true, trashedAt: true },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      entity: 'project',
      action: 'updated',
      id: projectId,
      data: {
        id: projectId,
        viewMode: 'BOARD',
        taskTotalCount: 3,
        taskCompletedCount: 2,
      },
    });
  });
});
