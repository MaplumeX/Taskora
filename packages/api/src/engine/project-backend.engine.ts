/**
 * Engine 实现的 Project 传输层 — 桌面端完全体（V2 spec，ADR 2026-09-20-local-first-engine）。
 *
 * Project 的全部读写直接作用于 Local Replica：断网全功能可用；写操作
 * 进 Outbox。领域规则（start、计划、完成、Trash 级联、进度计数）来自
 * @taskora/engine 的 domain 纯函数，与 REST 服务共用（local-first-v3
 * issue 04）；排序位次沿 Position（新项目追加末尾）。
 */

import { currentLegacyDateTimeZone, currentReviewContext, currentTimeZone } from '@/utils/date';
import type { CalendarZones, Engine, ReplicaRow } from '@taskora/engine';
import {
  buildReviewQueue,
  countProjectTasks,
  normalizeRepeatRule,
  planMarkReviewed,
  planProjectComplete,
  planProjectCreate,
  planProjectDuplicate,
  planProjectParentReactivation,
  planProjectRepeatSkip,
  nextCopySettledAt,
  projectNextCopyBlock,
  planProjectRestore,
  planProjectTrash,
  planProjectUpdate,
  planRepeatProjectInstance,
  positionAfter,
  projectReopenPatch,
  projectUpdatePutsBack,
  repeatDerivationTarget,
  RepeatSkipBlockedError,
  repositionMinimal,
  topologicalTaskOrder,
  type ProjectContentsSource,
  type RepeatProjectCopy,
} from '@taskora/engine';
import {
  ProjectStatus,
  type CompleteProjectDto,
  type CreateProjectDto,
  type ProjectResponseDto,
  type ReviewQueue,
  type TagResponseDto,
  type UpdateProjectDto,
} from '@taskora/shared';

import type { ProjectBackend } from '../api/project-backend';
import {
  attachmentSources,
  blockedByIdsOf,
  positionedRows,
  projectRowToDto,
  tagIndexFor,
} from './mappers';

function zones(): CalendarZones {
  return { timeZone: currentTimeZone(), legacyDateTimeZone: currentLegacyDateTimeZone() };
}

function tagIdsOf(row: ReplicaRow): string[] {
  return Array.isArray(row.fields.tagIds) ? (row.fields.tagIds as string[]) : [];
}

export interface EngineProjectBackendOptions {
  engine: Engine;
}

export function createEngineProjectBackend(options: EngineProjectBackendOptions): ProjectBackend {
  const { engine } = options;

  const tagIndex = (): Promise<Map<string, TagResponseDto>> => tagIndexFor(engine);

  /** 一批项目的进度计数（一次查询；逐项目各扫一遍是 N 次全表扫描）。 */
  async function projectCountsFor(
    projectIds: string[],
  ): Promise<Map<string, { total: number; completed: number }>> {
    const tasks = await engine.list('task', {
      where: { projectId: { in: projectIds }, trashedAt: null },
    });
    return countProjectTasks(
      projectIds,
      tasks.map((row) => ({
        projectId: row.fields.projectId,
        status: row.fields.status,
        trashedAt: row.fields.trashedAt,
      })),
    );
  }

  async function projectCounts(projectId: string): Promise<{ total: number; completed: number }> {
    return (await projectCountsFor([projectId])).get(projectId)!;
  }

  async function projectDto(id: string): Promise<ProjectResponseDto> {
    const row = await engine.get('project', id);
    if (!row) throw new Error(`Project not found: ${id}`);
    const counts = await projectCounts(id);
    return projectRowToDto(row, await tagIndex(), counts.total, counts.completed);
  }

  /** 校验项目所挂区域分组必须归属同一 Area 且非项目分组。 */
  async function assertAreaHeading(
    areaId: string | null,
    headingId: string | null | undefined,
  ): Promise<void> {
    if (!headingId) return;
    if (!areaId) throw new Error('Project heading requires an area');
    const heading = await engine.get('project-heading', headingId);
    if (
      !heading ||
      (heading.fields.projectId ?? null) !== null ||
      (heading.fields.areaId ?? null) !== areaId
    ) {
      throw new Error('Heading does not belong to target area');
    }
  }

  /** 活跃项目进入已归档区域分组时自动取消归档该分组（See ADR 2026-12-15-area-heading-projects）。 */
  async function reactivateAreaHeading(state: {
    status: unknown;
    trashedAt: unknown;
    headingId: string | null;
  }): Promise<void> {
    if (state.status !== ProjectStatus.ACTIVE || state.trashedAt != null || !state.headingId) {
      return;
    }
    const heading = await engine.get('project-heading', state.headingId);
    const plan = planProjectParentReactivation({
      status: state.status,
      trashedAt: state.trashedAt,
      heading: heading ? { status: heading.fields.status } : null,
    });
    if (plan.heading) {
      await engine.update('project-heading', state.headingId, { ...plan.heading });
    }
  }

  /**
   * 重复项目派生（recurring-projects spec / ADR 2026-09-23-deterministic-repeat-instance-ids）：完成的设备在本地
   * 派生下一轮项目（规则见 domain planRepeatProjectInstance），连同
   * Headings / 任务 / Subtask 副本写入 Local Replica、走 Outbox。parent 为
   * 完成前的项目行，tasks 为完成前项目下的全部任务行。
   */
  async function deriveRepeatProject(
    parent: ReplicaRow,
    tasks: readonly ReplicaRow[],
    completedAt: string | null,
  ): Promise<string | null> {
    const f = parent.fields;
    const plan = planRepeatProjectInstance(
      {
        id: parent.id,
        title: (f.title as string) ?? '',
        notes: (f.notes as string | null) ?? null,
        scheduledDate: f.scheduledDate,
        occurrenceDate: f.occurrenceDate,
        dueDate: f.dueDate,
        repeatRule: normalizeRepeatRule(f.repeatRule),
        reviewInterval: f.reviewInterval,
        viewMode: f.viewMode,
        areaId: (f.areaId as string | null) ?? null,
        headingId: (f.headingId as string | null) ?? null,
        tagIds: tagIdsOf(parent),
      },
      completedAt,
      zones(),
      currentReviewContext(),
    );
    if (!plan) return null;
    const linked = await engine.list('project', {
      where: { repeatSourceId: parent.id, trashedAt: null },
      limit: 1,
    });
    const plannedRow = await engine.get('project', plan.id);
    const target = repeatDerivationTarget({
      hasLinkedInstance: linked.length > 0,
      plannedId: plannedRow
        ? plannedRow.fields.trashedAt
          ? 'trashed'
          : 'live'
        : (await engine.isCompacted('project', plan.id))
          ? 'compacted'
          : 'absent',
    });
    if (target === 'skip') return null;

    // 侧边栏中紧跟来源项目
    const projects = await engine.list('project');
    const instanceId = await engine.create('project', {
      ...(target === 'planned' ? { id: plan.id } : {}),
      ...plan.project,
      position: positionAfter(projects, parent.id),
    });
    await reactivateAreaHeading({
      status: plan.project.status,
      trashedAt: plan.project.trashedAt,
      headingId: plan.project.headingId,
    });

    await writeProjectCopy(plan.copyFor(instanceId, await contentsOf(parent.id, tasks)));
    return instanceId;
  }

  /** 来源项目的内容（Headings / 任务 / Subtask / 附件），供整份复制。 */
  async function contentsOf(
    projectId: string,
    tasks: readonly ReplicaRow[],
  ): Promise<ProjectContentsSource> {
    const taskIds = { in: tasks.map((row) => row.id) };
    const [headings, subtasks, attachments] = await Promise.all([
      engine.list('project-heading', { where: { projectId } }),
      engine.list('subtask', { where: { taskId: taskIds } }),
      engine.list('attachment', { where: { taskId: taskIds } }),
    ]);
    return {
      headings: positionedRows(headings).map((heading, index) => ({
        ...heading,
        title: (headings[index].fields.title as string) ?? '',
      })),
      tasks: positionedRows(tasks).map((task, index) => {
        const t = tasks[index].fields;
        return {
          ...task,
          title: (t.title as string) ?? '',
          notes: (t.notes as string | null) ?? null,
          start: t.start,
          scheduledDate: t.scheduledDate,
          occurrenceDate: t.occurrenceDate,
          dueDate: t.dueDate,
          reminderTime: (t.reminderTime as string | null) ?? null,
          repeatRule: normalizeRepeatRule(t.repeatRule),
          repeatSourceId: (t.repeatSourceId as string | null) ?? null,
          trashedAt: t.trashedAt,
          headingId: (t.headingId as string | null) ?? null,
          areaId: (t.areaId as string | null) ?? null,
          tagIds: tagIdsOf(tasks[index]),
          blockedByIds: blockedByIdsOf(tasks[index]),
          graphPosition: t.graphPosition,
        };
      }),
      subtasks: positionedRows(subtasks).map((subtask, index) => ({
        ...subtask,
        title: (subtasks[index].fields.title as string) ?? '',
        taskId: (subtasks[index].fields.taskId as string) ?? '',
      })),
      attachments: attachmentSources(attachments),
    };
  }

  async function writeProjectCopy(copy: RepeatProjectCopy): Promise<void> {
    for (const heading of copy.headings) await engine.create('project-heading', { ...heading });
    for (const task of topologicalTaskOrder(copy.tasks)) await engine.create('task', { ...task });
    for (const subtask of copy.subtasks) await engine.create('subtask', { ...subtask });
    for (const attachment of copy.attachments) {
      await engine.create('attachment', { ...attachment });
    }
  }

  return {
    async getProjects(): Promise<ProjectResponseDto[]> {
      const index = await tagIndex();
      const projects = await engine.list('project', { where: { trashedAt: null } });
      const counts = await projectCountsFor(projects.map((row) => row.id));
      return projects.map((row) => {
        const { total, completed } = counts.get(row.id)!;
        return projectRowToDto(row, index, total, completed);
      });
    },

    async getProject(id: string): Promise<ProjectResponseDto> {
      return projectDto(id);
    },

    async createProject(data: CreateProjectDto): Promise<ProjectResponseDto> {
      const fields = planProjectCreate(data, zones(), currentReviewContext());
      await assertAreaHeading(fields.areaId, fields.headingId);
      // 新项目排末尾（Position 追加）
      const existing = await engine.list('project');
      const id = await engine.create('project', {
        ...fields,
        position: positionAfter(
          existing,
          existing.length > 0 ? existing[existing.length - 1].id : null,
        ),
      });
      await reactivateAreaHeading({
        status: fields.status,
        trashedAt: fields.trashedAt,
        headingId: fields.headingId,
      });
      return projectDto(id);
    },

    async updateProject(id: string, data: UpdateProjectDto): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      const f = existing.fields;
      const patch = planProjectUpdate(
        { ...f, start: f.start, scheduledDate: f.scheduledDate },
        data,
        zones(),
        currentReviewContext(),
      );
      const nextAreaId =
        patch.areaId !== undefined ? patch.areaId : ((f.areaId as string | null) ?? null);
      const nextHeadingId =
        patch.headingId !== undefined ? patch.headingId : ((f.headingId as string | null) ?? null);
      if (patch.headingId !== undefined) {
        await assertAreaHeading(nextAreaId, patch.headingId);
      }
      // Trash 中改日期 / 区域 / 标签等即放回，级联同 restoreProject
      if (f.trashedAt != null && projectUpdatePutsBack(data)) {
        const tasks = await engine.list('task', {
          where: { projectId: id, trashedAt: { notNull: true } },
        });
        const plan = planProjectRestore(
          f.trashedAt,
          tasks.map((row) => ({ id: row.id, trashedAt: row.fields.trashedAt })),
        );
        await engine.update('project', id, { ...patch, ...plan.project });
        await engine.updateMany(
          'task',
          plan.tasks.map(({ id: taskId, patch: taskPatch }) => ({
            id: taskId,
            patch: { ...taskPatch },
          })),
        );
        await reactivateAreaHeading({
          status: f.status,
          trashedAt: null,
          headingId: nextHeadingId,
        });
        return projectDto(id);
      }
      await engine.update('project', id, { ...patch });
      await reactivateAreaHeading({
        status: f.status,
        trashedAt: f.trashedAt,
        headingId: nextHeadingId,
      });
      return projectDto(id);
    },

    async deleteProject(id: string): Promise<void> {
      const tasks = await engine.list('task', { where: { projectId: id } });
      const plan = planProjectTrash(
        new Date().toISOString(),
        tasks.map((row) => ({ id: row.id, trashedAt: row.fields.trashedAt })),
      );
      await engine.update('project', id, { ...plan.project });
      await engine.updateMany(
        'task',
        plan.tasks.map(({ id: taskId, patch }) => ({ id: taskId, patch: { ...patch } })),
      );
    },

    async restoreProject(id: string): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      const tasks = await engine.list('task', {
        where: { projectId: id, trashedAt: { notNull: true } },
      });
      const plan = planProjectRestore(
        existing.fields.trashedAt,
        tasks.map((row) => ({ id: row.id, trashedAt: row.fields.trashedAt })),
      );
      await engine.update('project', id, { ...plan.project });
      await engine.updateMany(
        'task',
        plan.tasks.map(({ id: taskId, patch }) => ({ id: taskId, patch: { ...patch } })),
      );
      await reactivateAreaHeading({
        status: existing.fields.status,
        trashedAt: null,
        headingId: (existing.fields.headingId as string | null) ?? null,
      });
      return projectDto(id);
    },

    async completeProject(id: string, options?: CompleteProjectDto): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      const tasks = await engine.list('task', { where: { projectId: id } });
      const completedAt = new Date().toISOString();
      const plan = planProjectComplete(
        existing.fields.status,
        completedAt,
        tasks.map((row) => ({
          id: row.id,
          status: row.fields.status,
          trashedAt: row.fields.trashedAt,
        })),
        options?.settleRemaining,
      );
      if (!plan) return projectDto(id);
      await engine.update('project', id, { ...plan.project });
      await engine.updateMany(
        'task',
        plan.tasks.map(({ id: taskId, patch }) => ({ id: taskId, patch: { ...patch } })),
      );
      if (plan.deriveRepeat) await deriveRepeatProject(existing, tasks, completedAt);
      return projectDto(id);
    },

    async createProjectNextCopy(id: string): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      const f = existing.fields;
      const linked = await engine.list('project', {
        where: { repeatSourceId: id, trashedAt: null },
        limit: 1,
      });
      const now = new Date().toISOString();
      const block = projectNextCopyBlock(
        {
          id,
          status: f.status,
          trashedAt: f.trashedAt,
          scheduledDate: f.scheduledDate,
          occurrenceDate: f.occurrenceDate,
          repeatRule: normalizeRepeatRule(f.repeatRule),
        },
        linked.length > 0,
        now,
        zones(),
      );
      if (block) throw new RepeatSkipBlockedError(block);
      // 与完成时同一派生（内容取当前这一轮；完成时刻见 nextCopySettledAt）
      const tasks = await engine.list('task', { where: { projectId: id } });
      const copyId = await deriveRepeatProject(
        existing,
        tasks,
        nextCopySettledAt(
          { scheduledDate: f.scheduledDate, repeatRule: normalizeRepeatRule(f.repeatRule) },
          now,
          zones(),
        ),
      );
      if (!copyId) throw new RepeatSkipBlockedError('next-exists');
      return projectDto(copyId);
    },

    async skipProject(id: string): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      const f = existing.fields;
      const [linked, tasks] = await Promise.all([
        engine.list('project', { where: { repeatSourceId: id, trashedAt: null }, limit: 1 }),
        engine.list('task', { where: { projectId: id } }),
      ]);
      const plan = planProjectRepeatSkip(
        {
          status: f.status,
          trashedAt: f.trashedAt,
          scheduledDate: f.scheduledDate,
          occurrenceDate: f.occurrenceDate,
          dueDate: f.dueDate,
          repeatRule: normalizeRepeatRule(f.repeatRule),
        },
        tasks.map((row) => ({
          id: row.id,
          status: row.fields.status,
          trashedAt: row.fields.trashedAt,
          scheduledDate: row.fields.scheduledDate,
          occurrenceDate: row.fields.occurrenceDate,
          dueDate: row.fields.dueDate,
        })),
        linked.length > 0,
        new Date().toISOString(),
        zones(),
      );
      if ('blocked' in plan) throw new RepeatSkipBlockedError(plan.blocked);
      await engine.update('project', id, { ...plan.project });
      await engine.updateMany(
        'task',
        plan.tasks.map(({ id: taskId, patch }) => ({ id: taskId, patch: { ...patch } })),
      );
      return projectDto(id);
    },

    async duplicateProject(id: string): Promise<ProjectResponseDto> {
      const source = await engine.get('project', id);
      if (!source) throw new Error(`Project not found: ${id}`);
      const f = source.fields;
      const plan = planProjectDuplicate(
        {
          title: (f.title as string) ?? '',
          notes: (f.notes as string | null) ?? null,
          start: f.start,
          scheduledDate: f.scheduledDate,
          occurrenceDate: f.occurrenceDate,
          dueDate: f.dueDate,
          repeatRule: normalizeRepeatRule(f.repeatRule),
          reviewInterval: f.reviewInterval,
          viewMode: f.viewMode,
          areaId: (f.areaId as string | null) ?? null,
          headingId: (f.headingId as string | null) ?? null,
          tagIds: tagIdsOf(source),
        },
        zones(),
        currentReviewContext(),
      );
      // 侧边栏中紧跟来源项目
      const projects = await engine.list('project');
      const copyId = await engine.create('project', {
        ...plan.project,
        position: positionAfter(projects, id),
      });
      await reactivateAreaHeading({
        status: plan.project.status,
        trashedAt: plan.project.trashedAt,
        headingId: plan.project.headingId,
      });
      const tasks = await engine.list('task', { where: { projectId: id } });
      await writeProjectCopy(plan.copyFor(copyId, await contentsOf(id, tasks)));
      return projectDto(copyId);
    },

    async uncompleteProject(id: string): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      await engine.update('project', id, { ...projectReopenPatch() });
      await reactivateAreaHeading({
        status: ProjectStatus.ACTIVE,
        trashedAt: existing.fields.trashedAt,
        headingId: (existing.fields.headingId as string | null) ?? null,
      });
      return projectDto(id);
    },

    async reorderProjects(orderedIds: string[]): Promise<void> {
      // 只给必须移动的行分配新 Position，一个事务一次通知（同 reorderTasks）
      const rows = await engine.list('project');
      const byId = new Map(rows.map((row) => [row.id, row]));
      const changes = repositionMinimal(
        orderedIds.flatMap((id) => {
          const row = byId.get(id);
          if (!row) return [];
          const position = row.fields.position;
          return [{ id, position: typeof position === 'string' ? position : null }];
        }),
      );
      await engine.updateMany(
        'project',
        changes.map(({ id, position }) => ({ id, patch: { position } })),
      );
    },

    async markProjectReviewed(id: string): Promise<ProjectResponseDto> {
      const existing = await engine.get('project', id);
      if (!existing) throw new Error(`Project not found: ${id}`);
      await engine.update('project', id, {
        ...planMarkReviewed(existing.fields, 'project', currentReviewContext()),
      });
      return projectDto(id);
    },

    async getReviewQueue(): Promise<ReviewQueue> {
      const [projects, areas] = await Promise.all([
        engine.list('project', { where: { trashedAt: null } }),
        engine.list('area'),
      ]);
      return buildReviewQueue(
        projects.map((row) => ({
          id: row.id,
          areaId: (row.fields.areaId as string | null) ?? null,
          position: (row.fields.position as string | null) ?? null,
          status: row.fields.status,
          trashedAt: row.fields.trashedAt,
          nextReviewDate: row.fields.nextReviewDate,
        })),
        areas.map((row) => ({
          id: row.id,
          position: (row.fields.position as string | null) ?? null,
          nextReviewDate: row.fields.nextReviewDate,
        })),
        currentReviewContext().today,
        zones(),
      );
    },
  };
}
