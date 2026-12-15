/**
 * Engine 实现的 Project Heading 传输层 — 桌面端完全体（V2 spec）。
 *
 * Heading 增删改/归档/布局重排全部本地。领域规则（删除 / 归档 / 转
 * 项目 / 布局校验与目标状态、列表顺序）来自 @taskora/engine 的 domain
 * 纯函数，与 REST 服务共用（local-first-v3 issue 04）；这里只负责读写
 * 副本与位次分配。
 */

import type { Engine, ListWhere } from '@taskora/engine';
import {
  assertHeadingHasNoLiveProjects,
  headingUnarchivePatch,
  isLayoutProject,
  isLayoutTask,
  mergeSlotOrder,
  planHeadingArchive,
  planHeadingDelete,
  planHeadingLayout,
  planHeadingMove,
  planHeadingProjectsArchive,
  planHeadingProjectsDelete,
  planHeadingToProject,
  planReorder,
  positionAfter,
  positionAtEnd,
  repositionMinimal,
  sortHeadings,
} from '@taskora/engine';
import { HeadingStatus } from '@taskora/shared';
import type { ProjectHeadingResponseDto } from '@taskora/shared';

import { currentReviewContext } from '@/utils/date';
import type { HeadingOwnerInput, ProjectHeadingBackend } from '../api/project-heading-backend';
import { positionedRows, projectHeadingRowToDto, projectRowToDto, tagRowToDto } from './mappers';

export interface EngineProjectHeadingBackendOptions {
  engine: Engine;
}

type ResolvedOwner =
  | { kind: 'project'; projectId: string }
  | { kind: 'area'; areaId: string };

function resolveOwner(owner: HeadingOwnerInput): ResolvedOwner {
  if (typeof owner === 'string') {
    if (!owner) throw new Error('projectId or areaId is required');
    return { kind: 'project', projectId: owner };
  }
  const hasProject = typeof owner.projectId === 'string' && owner.projectId.length > 0;
  const hasArea = typeof owner.areaId === 'string' && owner.areaId.length > 0;
  if (hasProject === hasArea) {
    throw new Error('Provide exactly one of projectId or areaId');
  }
  return hasProject
    ? { kind: 'project', projectId: owner.projectId! }
    : { kind: 'area', areaId: owner.areaId! };
}

export function createEngineProjectHeadingBackend(
  options: EngineProjectHeadingBackendOptions,
): ProjectHeadingBackend {
  const { engine } = options;

  async function headingDto(id: string): Promise<ProjectHeadingResponseDto> {
    const row = await engine.get('project-heading', id);
    if (!row) throw new Error(`Heading not found: ${id}`);
    return projectHeadingRowToDto(row);
  }

  /** 项目存在校验（不过滤 trashedAt：Trash 里的项目详情仍管理分组）。 */
  async function assertProject(projectId: string): Promise<void> {
    const project = await engine.get('project', projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
  }

  async function assertArea(areaId: string): Promise<void> {
    const area = await engine.get('area', areaId);
    if (!area) throw new Error(`Area not found: ${areaId}`);
  }

  async function assertOwner(owner: ResolvedOwner): Promise<void> {
    if (owner.kind === 'project') await assertProject(owner.projectId);
    else await assertArea(owner.areaId);
  }

  function ownerWhere(owner: ResolvedOwner): ListWhere {
    return owner.kind === 'project' ? { projectId: owner.projectId } : { areaId: owner.areaId };
  }

  /** heading 下的直接 tasks（含 trashed）。 */
  async function tasksUnderHeading(headingId: string) {
    return engine.list('task', { where: { headingId } });
  }

  /** heading 下的直接 projects（含 trashed）。 */
  async function projectsUnderHeading(headingId: string) {
    return engine.list('project', { where: { headingId } });
  }

  const taskStates = (rows: Awaited<ReturnType<typeof tasksUnderHeading>>) =>
    rows.map((row) => ({ id: row.id, status: row.fields.status, trashedAt: row.fields.trashedAt }));

  const projectStates = (rows: Awaited<ReturnType<typeof projectsUnderHeading>>) =>
    rows.map((row) => ({ id: row.id, status: row.fields.status, trashedAt: row.fields.trashedAt }));

  return {
    async getProjectHeadings(ownerInput, options) {
      const owner = resolveOwner(ownerInput);
      await assertOwner(owner);
      const headings = (await engine.list('project-heading', { where: ownerWhere(owner) })).filter(
        (row) => options?.includeArchived || row.fields.status === HeadingStatus.ACTIVE,
      );
      const rowById = new Map(headings.map((row) => [row.id, row]));
      return sortHeadings(positionedRows(headings)).map(({ id }) =>
        projectHeadingRowToDto(rowById.get(id)!),
      );
    },

    async getActiveHeadings() {
      const headings = await engine.list('project-heading', {
        where: { status: HeadingStatus.ACTIVE },
      });
      const rowById = new Map(headings.map((row) => [row.id, row]));
      return sortHeadings(positionedRows(headings)).map(({ id }) =>
        projectHeadingRowToDto(rowById.get(id)!),
      );
    },

    async createProjectHeading(data) {
      const owner = resolveOwner(data);
      await assertOwner(owner);
      const siblings = await engine.list('project-heading', {
        where: ownerWhere(owner),
      });
      const id = await engine.create('project-heading', {
        projectId: owner.kind === 'project' ? owner.projectId : null,
        areaId: owner.kind === 'area' ? owner.areaId : null,
        title: data.title,
        // 追加末尾
        position: positionAtEnd(positionedRows(siblings)),
        status: HeadingStatus.ACTIVE,
        completedAt: null,
      });
      return headingDto(id);
    },

    async updateProjectHeading(id, data) {
      const existing = await engine.get('project-heading', id);
      if (!existing) throw new Error(`Heading not found: ${id}`);
      const patch: Record<string, unknown> = {};
      if (data.title !== undefined) patch.title = data.title;
      await engine.update('project-heading', id, patch);
      return headingDto(id);
    },

    async deleteProjectHeading(id) {
      const existing = await engine.get('project-heading', id);
      if (!existing) throw new Error(`Heading not found: ${id}`);
      const now = new Date().toISOString();
      const [directTasks, headingProjects] = await Promise.all([
        tasksUnderHeading(id),
        projectsUnderHeading(id),
      ]);
      const projectTasks =
        headingProjects.length > 0
          ? await engine.list('task', {
              where: { projectId: { in: headingProjects.map((row) => row.id) } },
            })
          : [];
      const trashes = planHeadingDelete(now, taskStates(directTasks));
      const projectPlan = planHeadingProjectsDelete(
        now,
        projectStates(headingProjects),
        projectTasks.map((row) => ({
          id: row.id,
          projectId: row.fields.projectId,
          trashedAt: row.fields.trashedAt,
        })),
      );
      await engine.updateMany(
        'task',
        [...trashes, ...projectPlan.tasks].map(({ id: taskId, patch }) => ({
          id: taskId,
          patch: { ...patch },
        })),
      );
      await engine.updateMany(
        'project',
        projectPlan.projects.map(({ id: projectId, patch }) => ({
          id: projectId,
          patch: { ...patch },
        })),
      );
      // 分组本身物理删除（Delete Request，ADR 2026-09-20-device-initiated-delete-requests）
      await engine.delete('project-heading', [id]);
    },

    async convertProjectHeadingToProject(id) {
      const heading = await engine.get('project-heading', id);
      if (!heading) throw new Error(`Heading not found: ${id}`);
      assertHeadingHasNoLiveProjects(
        projectStates(await projectsUnderHeading(id)),
        'convert-to-project',
      );
      let sourceAreaId: string | null = null;
      if (typeof heading.fields.projectId === 'string') {
        const source = await engine.get('project', heading.fields.projectId);
        if (!source) throw new Error(`Project not found: ${heading.fields.projectId}`);
        sourceAreaId = (source.fields.areaId as string | null) ?? null;
      } else if (typeof heading.fields.areaId === 'string') {
        await assertArea(heading.fields.areaId);
        sourceAreaId = heading.fields.areaId;
      }
      const plan = planHeadingToProject(
        (heading.fields.title as string) ?? '',
        sourceAreaId,
        currentReviewContext(),
      );

      // 新项目排末尾（Position 追加）
      const projects = await engine.list('project');
      const projectId = await engine.create('project', {
        ...plan.project,
        position: positionAfter(
          projects,
          projects.length > 0 ? projects[projects.length - 1].id : null,
        ),
      });

      const tasks = await tasksUnderHeading(id);
      await engine.updateMany(
        'task',
        tasks.map((row) => ({ id: row.id, patch: { ...plan.taskPatch(projectId) } })),
      );
      await engine.delete('project-heading', [id]);

      const row = await engine.get('project', projectId);
      if (!row) throw new Error(`Project not found: ${projectId}`);
      const tags = new Map((await engine.list('tag')).map((t) => [t.id, tagRowToDto(t)]));
      return projectRowToDto(row, tags, 0, 0);
    },

    async moveProjectHeading(id, targetInput) {
      const target = resolveOwner(targetInput);
      const heading = await engine.get('project-heading', id);
      if (!heading) throw new Error(`Heading not found: ${id}`);
      const sameOwner =
        target.kind === 'project'
          ? heading.fields.projectId === target.projectId && (heading.fields.areaId ?? null) === null
          : heading.fields.areaId === target.areaId && (heading.fields.projectId ?? null) === null;
      if (sameOwner) return projectHeadingRowToDto(heading);
      await assertOwner(target);
      const headingProjects = await projectsUnderHeading(id);
      if (target.kind === 'project') {
        assertHeadingHasNoLiveProjects(projectStates(headingProjects), 'move-to-project');
      }
      const plan = planHeadingMove(
        target.kind === 'project' ? { projectId: target.projectId } : { areaId: target.areaId },
      );
      const siblings = await engine.list('project-heading', { where: ownerWhere(target) });
      // 先写分组再写任务与项目（合并修复按分组当前归属校验 headingId）
      await engine.update('project-heading', id, {
        ...plan.headingPatch,
        position: positionAtEnd(positionedRows(siblings)),
      });
      const tasks = await tasksUnderHeading(id);
      await engine.updateMany(
        'task',
        tasks.map((row) => ({ id: row.id, patch: { ...plan.taskPatch } })),
      );
      await engine.updateMany(
        'project',
        headingProjects.map((row) => ({ id: row.id, patch: { ...plan.projectPatch } })),
      );
      return headingDto(id);
    },

    async reorderProjectHeadingLayout(data) {
      const owner = resolveOwner(data);
      await assertOwner(owner);
      const includesProjects =
        owner.kind === 'area' &&
        (data.ungroupedProjectIds !== undefined ||
          data.groups.some((group) => group.projectIds !== undefined));
      const headings = await engine.list('project-heading', {
        where: { ...ownerWhere(owner), status: HeadingStatus.ACTIVE },
      });
      const ownerTasks = (
        await engine.list('task', {
          where:
            owner.kind === 'project'
              ? { projectId: owner.projectId, trashedAt: null }
              : { areaId: owner.areaId, projectId: null, trashedAt: null },
        })
      ).filter((row) => isLayoutTask(row.fields as { status: unknown; trashedAt: unknown }));
      const allProjects = includesProjects ? await engine.list('project') : [];
      const areaLayoutProjects = includesProjects
        ? allProjects.filter(
            (row) =>
              row.fields.areaId === owner.areaId &&
              isLayoutProject(row.fields as { status: unknown; trashedAt: unknown }),
          )
        : undefined;
      // 校验（与当前数据不符 → HeadingLayoutMismatchError，要求刷新重试）并得到目标状态
      const plan = planHeadingLayout(
        data,
        headings.map((row) => row.id),
        ownerTasks.map((row) => row.id),
        areaLayoutProjects?.map((row) => row.id),
      );

      // 只写真正变化的字段，一个事务一次通知：heading 的位次、task
      // 的 headingId（跨组移动）与 position（按整页视觉顺序，只给必须
      // 移动的行分配新键）。
      const taskById = new Map(ownerTasks.map((row) => [row.id, row]));
      const patches = new Map<string, Record<string, unknown>>();
      const patchOf = (id: string) => {
        const patch = patches.get(id) ?? {};
        patches.set(id, patch);
        return patch;
      };
      for (const { id, headingId } of plan.taskHeading) {
        if ((taskById.get(id)?.fields.headingId ?? null) !== headingId) {
          patchOf(id).headingId = headingId;
        }
      }
      const moved = repositionMinimal(
        plan.visualTaskIds.map((id) => {
          const position = taskById.get(id)?.fields.position;
          return { id, position: typeof position === 'string' ? position : null };
        }),
      );
      for (const { id, position } of moved) patchOf(id).position = position;

      const projectPatches = new Map<string, Record<string, unknown>>();
      if (plan.projectHeading && plan.visualProjectIds) {
        const projectById = new Map(allProjects.map((row) => [row.id, row]));
        const projectPatchOf = (id: string) => {
          const patch = projectPatches.get(id) ?? {};
          projectPatches.set(id, patch);
          return patch;
        };
        for (const { id, headingId } of plan.projectHeading) {
          if ((projectById.get(id)?.fields.headingId ?? null) !== headingId) {
            projectPatchOf(id).headingId = headingId;
          }
        }
        // 合并回全量项目槽位，避免区域内项目重排影响其他区域在全局的相对顺序。
        // See ADR 2026-12-15-area-heading-projects.
        const mergedOrder = mergeSlotOrder(
          allProjects.map((row) => row.id),
          plan.visualProjectIds,
        );
        const movedProjects = repositionMinimal(
          mergedOrder.flatMap((id) => {
            const row = projectById.get(id);
            if (!row) return [];
            const position = row.fields.position;
            return [{ id, position: typeof position === 'string' ? position : null }];
          }),
        );
        for (const { id, position } of movedProjects) projectPatchOf(id).position = position;
      }

      await engine.updateMany(
        'project-heading',
        planReorder(positionedRows(headings), plan.headingOrder).map(({ id, patch }) => ({
          id,
          patch: { ...patch },
        })),
      );
      await engine.updateMany(
        'task',
        [...patches].map(([id, patch]) => ({ id, patch })),
      );
      if (projectPatches.size > 0) {
        await engine.updateMany(
          'project',
          [...projectPatches].map(([id, patch]) => ({ id, patch })),
        );
      }
    },

    async archiveProjectHeading(id) {
      const existing = await engine.get('project-heading', id);
      if (!existing) throw new Error(`Heading not found: ${id}`);
      const now = new Date().toISOString();
      const [directTasks, headingProjects] = await Promise.all([
        tasksUnderHeading(id),
        projectsUnderHeading(id),
      ]);
      const projectTasks =
        headingProjects.length > 0
          ? await engine.list('task', {
              where: { projectId: { in: headingProjects.map((row) => row.id) } },
            })
          : [];
      const plan = planHeadingArchive(now, taskStates(directTasks));
      const projectPlan = planHeadingProjectsArchive(
        now,
        projectStates(headingProjects),
        projectTasks.map((row) => ({
          id: row.id,
          projectId: row.fields.projectId,
          status: row.fields.status,
          trashedAt: row.fields.trashedAt,
        })),
      );
      await engine.updateMany(
        'task',
        [...plan.tasks, ...projectPlan.tasks].map(({ id: taskId, patch }) => ({
          id: taskId,
          patch: { ...patch },
        })),
      );
      await engine.updateMany(
        'project',
        projectPlan.projects.map(({ id: projectId, patch }) => ({
          id: projectId,
          patch: { ...patch },
        })),
      );
      await engine.update('project-heading', id, { ...plan.heading });
      return headingDto(id);
    },

    async unarchiveProjectHeading(id) {
      const existing = await engine.get('project-heading', id);
      if (!existing) throw new Error(`Heading not found: ${id}`);
      await engine.update('project-heading', id, { ...headingUnarchivePatch() });
      return headingDto(id);
    },
  };
}
