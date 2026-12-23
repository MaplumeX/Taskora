import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../src/prisma/prisma.service';
import { ProjectsService } from '../src/projects/projects.service';

describe('ProjectsService', () => {
  let service: ProjectsService;
  let mockPrisma: InstanceType<typeof PrismaService>;

  beforeEach(() => {
    mockPrisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ preferences: { timeZone: 'UTC' } }) },
      project: {
        create: vi.fn(),
        findMany: vi.fn(),
        findFirst: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        updateMany: vi.fn(),
        aggregate: vi.fn(),
      },
      task: {
        updateMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      projectTag: {
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      $transaction: vi.fn((promises: unknown[]) => Promise.all(promises)),
    } as unknown as InstanceType<typeof PrismaService>;

    service = new ProjectsService(mockPrisma, undefined as never); // 只测读路径;
  });

  describe('findAll', () => {
    it('should return all non-trashed projects ordered by Position', async () => {
      const userId = 'user-1';
      const expected = [
        {
          id: 'project-1',
          title: 'A',
          notes: null,
          userId,
          position: 'a0',
          repeatRule: null,
          reviewInterval: null,
          tags: [],
        },
        {
          id: 'project-2',
          title: 'B',
          notes: null,
          userId,
          position: 'a1',
          repeatRule: null,
          reviewInterval: null,
          tags: [],
        },
      ];
      mockPrisma.project.findMany.mockResolvedValue([expected[1], expected[0]]);
      // 进度计数：非 Trash 任务总数 / 已了结（完成 + 取消）数
      mockPrisma.task.findMany.mockResolvedValue([
        ...Array.from({ length: 2 }, () => ({
          projectId: 'project-1',
          status: 'ACTIVE',
          trashedAt: null,
        })),
        { projectId: 'project-1', status: 'COMPLETED', trashedAt: null },
        { projectId: 'project-1', status: 'COMPLETED', trashedAt: null },
        { projectId: 'project-1', status: 'CANCELLED', trashedAt: null },
      ]);

      const result = await service.findAll(userId);

      expect(mockPrisma.project.findMany).toHaveBeenCalledWith({
        where: { userId, trashedAt: null },
        include: { tags: { include: { tag: true } } },
      });
      expect(result).toEqual([
        { ...expected[0], taskTotalCount: 5, taskCompletedCount: 3 },
        { ...expected[1], taskTotalCount: 0, taskCompletedCount: 0 },
      ]);
    });
  });

  describe('findOne', () => {
    it('should return a project by id', async () => {
      const userId = 'user-1';
      const projectId = 'project-1';
      const expected = {
        id: projectId,
        title: 'Taskora',
        notes: null,
        userId,
        repeatRule: null,
        reviewInterval: null,
        tags: [],
        taskTotalCount: 5,
        taskCompletedCount: 2,
      };
      mockPrisma.project.findFirst.mockResolvedValue({
        id: projectId,
        title: 'Taskora',
        notes: null,
        userId,
        tags: [],
      });
      mockPrisma.task.findMany.mockResolvedValue([
        ...Array.from({ length: 3 }, () => ({ projectId, status: 'ACTIVE', trashedAt: null })),
        { projectId, status: 'COMPLETED', trashedAt: null },
        { projectId, status: 'CANCELLED', trashedAt: null },
      ]);

      const result = await service.findOne(userId, projectId);

      expect(mockPrisma.project.findFirst).toHaveBeenCalledWith({
        where: { id: projectId, userId },
        include: { tags: { include: { tag: true } } },
      });
      expect(result).toEqual(expected);
    });

    it('should throw NotFoundException when project does not exist', async () => {
      mockPrisma.project.findFirst.mockResolvedValue(null);

      await expect(service.findOne('user-1', 'nonexistent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('complete repeating project', () => {
    it('derives next repeat project instance preserving viewMode', async () => {
      const writes: Array<{ entity: string; id: string; fields: Record<string, unknown> }> = [];
      const tx = {
        project: {
          findFirst: vi.fn().mockResolvedValue(null),
          findMany: vi.fn().mockResolvedValue([{ id: 'project-1', position: 'a0' }]),
        },
        compactedEntity: { findFirst: vi.fn().mockResolvedValue(null) },
        projectHeading: { findMany: vi.fn().mockResolvedValue([]) },
        subtask: { findMany: vi.fn().mockResolvedValue([]) },
        attachment: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const mockHub = {
        writeAsHub: vi.fn(
          async (
            _userId: string,
            fn: (batch: {
              tx: typeof tx;
              write: (entity: string, id: string, fields: Record<string, unknown>) => Promise<void>;
            }) => Promise<unknown>,
          ) =>
            fn({
              tx,
              write: async (entity, id, fields) => {
                writes.push({ entity, id, fields });
              },
            }),
        ),
      };
      const projectRow = {
        id: 'project-1',
        title: 'Sprint Board',
        notes: null,
        userId: 'user-1',
        status: 'ACTIVE',
        start: 'ANYTIME',
        scheduledDate: new Date('2030-01-07T00:00:00.000Z'),
        occurrenceDate: null,
        dueDate: null,
        repeatRule: '{"unit":"week","interval":1,"anchor":"scheduled"}',
        reviewInterval: null,
        viewMode: 'BOARD',
        areaId: null,
        headingId: null,
        tags: [],
      };
      mockPrisma.project.findFirst.mockResolvedValue(projectRow);
      mockPrisma.task.findMany.mockResolvedValue([]);

      const writeService = new ProjectsService(mockPrisma, mockHub as never);
      await writeService.complete('user-1', 'project-1');

      const derived = writes.find((w) => w.entity === 'project' && w.id !== 'project-1');
      expect(derived).toBeDefined();
      expect(derived!.fields.viewMode).toBe('BOARD');
      expect(derived!.fields.repeatSourceId).toBe('project-1');
    });
  });
});
