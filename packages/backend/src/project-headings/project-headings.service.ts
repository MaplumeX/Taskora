import { randomUUID } from 'node:crypto';

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  HeadingContainsProjectsError,
  HeadingLayoutMismatchError,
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
  positionAtEnd,
  positionBetween,
  sortHeadings,
} from '@taskora/engine';
import { HeadingStatus, TaskStatus } from '@taskora/shared';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { edgePositions, toWireFields } from '../common/domain-storage';
import { sortByPosition } from '../common/position-order';
import { SyncHubService, type HubWriteBatch } from '../sync/sync-hub.service';
import { userReviewSettings } from '../users/account-time-zone';
import {
  CreateProjectHeadingDto,
  ReorderProjectHeadingLayoutDto,
  UpdateProjectHeadingDto,
} from './dto/project-headings.dto';

type ResolvedOwner =
  | { kind: 'project'; projectId: string }
  | { kind: 'area'; areaId: string };

type HeadingOwnerInput = string | { projectId?: string | null; areaId?: string | null };

function resolveOwnerInput(owner: HeadingOwnerInput): ResolvedOwner {
  if (typeof owner === 'string') {
    if (!owner) throw new BadRequestException('projectId or areaId is required');
    return { kind: 'project', projectId: owner };
  }
  const hasProject = typeof owner.projectId === 'string' && owner.projectId.length > 0;
  const hasArea = typeof owner.areaId === 'string' && owner.areaId.length > 0;
  if (hasProject === hasArea) {
    throw new BadRequestException('Provide exactly one of projectId or areaId');
  }
  return hasProject
    ? { kind: 'project', projectId: owner.projectId! }
    : { kind: 'area', areaId: owner.areaId! };
}

/**
 * 分组的 REST 写路径。领域规则（删除 / 归档 / 转项目 / 布局校验与目标
 * 状态、列表顺序）来自 @taskora/engine 的 domain 纯函数，与设备的 Engine
 * 后端共用（local-first-v3 issue 04）；写入经 Sync Hub 的合并器（虚拟
 * 设备 0，issue 05）。
 */
@Injectable()
export class ProjectHeadingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: SyncHubService,
  ) {}

  private async assertProjectOwnership(
    userId: string,
    projectId: string,
    tx: Pick<Prisma.TransactionClient, 'project'> = this.prisma,
  ) {
    // 不过滤 trashedAt：废纸篓项目详情页仍需展示/管理 headings，与 ProjectsService.findOne 对齐
    const project = await tx.project.findFirst({
      where: { id: projectId, userId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
  }

  private async assertAreaOwnership(
    userId: string,
    areaId: string,
    tx: Pick<Prisma.TransactionClient, 'area'> = this.prisma,
  ) {
    const area = await tx.area.findFirst({
      where: { id: areaId, userId },
      select: { id: true },
    });
    if (!area) {
      throw new NotFoundException('Area not found');
    }
  }

  private async assertOwnerOwnership(
    userId: string,
    owner: ResolvedOwner,
    tx: Pick<Prisma.TransactionClient, 'project' | 'area'> = this.prisma,
  ) {
    if (owner.kind === 'project') {
      await this.assertProjectOwnership(userId, owner.projectId, tx);
    } else {
      await this.assertAreaOwnership(userId, owner.areaId, tx);
    }
  }

  async findAll(userId: string, ownerInput: HeadingOwnerInput, includeArchived?: boolean) {
    const owner = resolveOwnerInput(ownerInput);
    await this.assertOwnerOwnership(userId, owner);
    const where: Prisma.ProjectHeadingWhereInput = {
      userId,
      ...(owner.kind === 'project' ? { projectId: owner.projectId } : { areaId: owner.areaId }),
      ...(includeArchived ? {} : { status: HeadingStatus.ACTIVE }),
    };
    // 顺序以 domain sortHeadings 为准（与设备同一规则）
    return sortHeadings(await this.prisma.projectHeading.findMany({ where }));
  }

  /** 所有项目与区域中未归档的 Heading（Quick Find 的导航目标）。 */
  async findActive(userId: string) {
    return sortHeadings(
      await this.prisma.projectHeading.findMany({
        where: { userId, status: HeadingStatus.ACTIVE },
      }),
    );
  }

  async create(userId: string, dto: CreateProjectHeadingDto) {
    const owner = resolveOwnerInput(dto);
    await this.assertOwnerOwnership(userId, owner);
    // 追加末尾
    const siblings = await this.prisma.projectHeading.findMany({
      where: {
        userId,
        ...(owner.kind === 'project' ? { projectId: owner.projectId } : { areaId: owner.areaId }),
      },
      select: { id: true, position: true },
    });
    const id = randomUUID();
    return this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project-heading', id, {
        title: dto.title,
        position: positionAtEnd(siblings),
        status: HeadingStatus.ACTIVE,
        completedAt: null,
        projectId: owner.kind === 'project' ? owner.projectId : null,
        areaId: owner.kind === 'area' ? owner.areaId : null,
      });
      return batch.tx.projectHeading.findUniqueOrThrow({ where: { id } });
    });
  }

  /** One heading by id (with project/area ownership check). */
  async findOne(userId: string, id: string) {
    const heading = await this.prisma.projectHeading.findFirst({
      where: { id, userId },
      select: { id: true, projectId: true, areaId: true, title: true, status: true },
    });
    if (!heading) {
      throw new NotFoundException('Heading not found');
    }
    if (heading.projectId) {
      await this.assertProjectOwnership(userId, heading.projectId);
    } else if (heading.areaId) {
      await this.assertAreaOwnership(userId, heading.areaId);
    }
    return heading;
  }

  /** 批内读本用户的分组并校验所属项目或区域，不存在即 404。 */
  private async requireHeading(batch: HubWriteBatch, userId: string, id: string) {
    const heading = await batch.tx.projectHeading.findFirst({
      where: { id, userId },
      include: { project: { select: { areaId: true } } },
    });
    if (!heading) {
      throw new NotFoundException('Heading not found');
    }
    if (heading.projectId) {
      await this.assertProjectOwnership(userId, heading.projectId, batch.tx);
    } else if (heading.areaId) {
      await this.assertAreaOwnership(userId, heading.areaId, batch.tx);
    }
    return heading;
  }

  async convertToProject(userId: string, id: string) {
    const { review } = await userReviewSettings(this.prisma, userId);
    return this.hub.writeAsHub(userId, async (batch) => {
      const heading = await this.requireHeading(batch, userId, id);
      const headingProjects = await batch.tx.project.findMany({
        where: { userId, headingId: id },
        select: { id: true, trashedAt: true },
      });
      try {
        assertHeadingHasNoLiveProjects(headingProjects, 'convert-to-project');
      } catch (error) {
        if (error instanceof HeadingContainsProjectsError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      // New project is appended after the user's last project in the sidebar.
      const { last } = await edgePositions(batch.tx, 'Project', userId);
      const sourceAreaId = heading.project?.areaId ?? heading.areaId ?? null;
      const plan = planHeadingToProject(heading.title, sourceAreaId, review);
      const projectId = randomUUID();
      await batch.write('project', projectId, {
        ...toWireFields(plan.project),
        position: positionBetween(last, null),
      });

      // 分组下的全部任务（含 Trash 里的）移入新项目，只改归属
      const tasks = await batch.tx.task.findMany({
        where: { userId, headingId: id },
        select: { id: true },
      });
      for (const task of tasks) {
        await batch.write('task', task.id, toWireFields(plan.taskPatch(projectId)));
      }

      await batch.delete('project-heading', [id]);

      const project = await batch.tx.project.findUniqueOrThrow({ where: { id: projectId } });
      return { ...project, tags: [] };
    });
  }

  async move(userId: string, id: string, targetInput: HeadingOwnerInput) {
    const target = resolveOwnerInput(targetInput);
    return this.hub.writeAsHub(userId, async (batch) => {
      const heading = await this.requireHeading(batch, userId, id);
      const sameOwner =
        target.kind === 'project'
          ? heading.projectId === target.projectId && heading.areaId === null
          : heading.areaId === target.areaId && heading.projectId === null;
      if (!sameOwner) {
        await this.assertOwnerOwnership(userId, target, batch.tx);
        const headingProjects = await batch.tx.project.findMany({
          where: { userId, headingId: id },
          select: { id: true, trashedAt: true },
        });
        if (target.kind === 'project') {
          try {
            assertHeadingHasNoLiveProjects(headingProjects, 'move-to-project');
          } catch (error) {
            if (error instanceof HeadingContainsProjectsError) {
              throw new BadRequestException(error.message);
            }
            throw error;
          }
        }
        const plan = planHeadingMove(
          target.kind === 'project' ? { projectId: target.projectId } : { areaId: target.areaId },
        );
        const siblings = await batch.tx.projectHeading.findMany({
          where: {
            userId,
            ...(target.kind === 'project'
              ? { projectId: target.projectId }
              : { areaId: target.areaId }),
          },
          select: { id: true, position: true },
        });
        // 先写分组再写任务与项目（合并修复按分组当前归属校验 headingId）
        await batch.write('project-heading', id, {
          ...plan.headingPatch,
          position: positionAtEnd(siblings),
        });
        const tasks = await batch.tx.task.findMany({
          where: { userId, headingId: id },
          select: { id: true },
        });
        for (const task of tasks) {
          await batch.write('task', task.id, toWireFields(plan.taskPatch));
        }
        for (const project of headingProjects) {
          await batch.write('project', project.id, toWireFields(plan.projectPatch));
        }
      }
      return batch.tx.projectHeading.findFirst({ where: { id, userId } });
    });
  }

  async update(userId: string, id: string, dto: UpdateProjectHeadingDto) {
    return this.hub.writeAsHub(userId, async (batch) => {
      await this.requireHeading(batch, userId, id);
      if (dto.title !== undefined) await batch.write('project-heading', id, { title: dto.title });
      return batch.tx.projectHeading.findFirst({ where: { id, userId } });
    });
  }

  async archive(userId: string, id: string) {
    return this.hub.writeAsHub(userId, async (batch) => {
      await this.requireHeading(batch, userId, id);
      const now = new Date().toISOString();
      const [tasks, projects] = await Promise.all([
        batch.tx.task.findMany({
          where: { userId, headingId: id },
          select: { id: true, status: true, trashedAt: true },
        }),
        batch.tx.project.findMany({
          where: { userId, headingId: id },
          select: { id: true, status: true, trashedAt: true },
        }),
      ]);
      const projectTasks =
        projects.length > 0
          ? await batch.tx.task.findMany({
              where: { userId, projectId: { in: projects.map((p) => p.id) } },
              select: { id: true, projectId: true, status: true, trashedAt: true },
            })
          : [];
      const plan = planHeadingArchive(now, tasks);
      const projectPlan = planHeadingProjectsArchive(now, projects, projectTasks);
      for (const task of plan.tasks) await batch.write('task', task.id, toWireFields(task.patch));
      for (const project of projectPlan.projects) {
        await batch.write('project', project.id, toWireFields(project.patch));
      }
      for (const task of projectPlan.tasks) {
        await batch.write('task', task.id, toWireFields(task.patch));
      }
      await batch.write('project-heading', id, toWireFields(plan.heading));
      return batch.tx.projectHeading.findFirst({ where: { id, userId } });
    });
  }

  async unarchive(userId: string, id: string) {
    return this.hub.writeAsHub(userId, async (batch) => {
      await this.requireHeading(batch, userId, id);
      await batch.write('project-heading', id, toWireFields(headingUnarchivePatch()));
      return batch.tx.projectHeading.findFirst({ where: { id, userId } });
    });
  }

  async reorder(userId: string, dto: ReorderProjectHeadingLayoutDto) {
    const owner = resolveOwnerInput(dto);
    return this.hub.writeAsHub(userId, async (batch) => {
      await this.assertOwnerOwnership(userId, owner, batch.tx);

      const headingWhere: Prisma.ProjectHeadingWhereInput = {
        userId,
        status: HeadingStatus.ACTIVE,
        ...(owner.kind === 'project' ? { projectId: owner.projectId } : { areaId: owner.areaId }),
      };
      const taskWhere: Prisma.TaskWhereInput = {
        userId,
        trashedAt: null,
        status: TaskStatus.ACTIVE,
        ...(owner.kind === 'project'
          ? { projectId: owner.projectId }
          : { areaId: owner.areaId, projectId: null }),
      };

      const includesProjects =
        owner.kind === 'area' &&
        (dto.ungroupedProjectIds !== undefined ||
          dto.groups.some((group) => group.projectIds !== undefined));
      const [headings, visibleTasks, allUserProjects] = await Promise.all([
        batch.tx.projectHeading.findMany({
          where: headingWhere,
          select: { id: true, position: true },
        }),
        batch.tx.task.findMany({
          where: taskWhere,
          select: { id: true, position: true, status: true, trashedAt: true },
        }),
        includesProjects
          ? batch.tx.project.findMany({
              where: { userId },
              select: { id: true, areaId: true, position: true, status: true, trashedAt: true },
            })
          : Promise.resolve([]),
      ]);
      const areaLayoutProjects = includesProjects
        ? allUserProjects.filter(
            (project) => project.areaId === owner.areaId && isLayoutProject(project),
          )
        : undefined;

      // 校验（与当前数据不符 → 400 要求刷新重试）并得到目标状态
      let plan: ReturnType<typeof planHeadingLayout>;
      try {
        plan = planHeadingLayout(
          dto,
          headings.map((heading) => heading.id),
          visibleTasks.filter(isLayoutTask).map((task) => task.id),
          areaLayoutProjects?.map((project) => project.id),
        );
      } catch (error) {
        if (error instanceof HeadingLayoutMismatchError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      // 与设备 Engine 后端同一口径：分组位次与任务位次（按整页视觉顺序）都只给
      // 必须移动的行分配新键；归属值未变的字段由 hub 跳过。
      const taskPosition = new Map(
        planReorder(visibleTasks, plan.visualTaskIds).map(({ id, patch }) => [id, patch.position]),
      );
      for (const { id, patch } of planReorder(headings, plan.headingOrder)) {
        await batch.write('project-heading', id, patch);
      }
      for (const { id, headingId } of plan.taskHeading) {
        const position = taskPosition.get(id);
        await batch.write('task', id, { headingId, ...(position ? { position } : {}) });
      }
      if (plan.projectHeading && plan.visualProjectIds) {
        // 合并回全量项目槽位，避免区域内项目重排影响其他区域在全局的相对顺序。
        // See ADR 2026-12-15-area-heading-projects.
        const sortedAll = sortByPosition(allUserProjects);
        const mergedOrder = mergeSlotOrder(
          sortedAll.map((project) => project.id),
          plan.visualProjectIds,
        );
        const projectPosition = new Map(
          planReorder(allUserProjects, mergedOrder).map(({ id, patch }) => [id, patch.position]),
        );
        const headingByProject = new Map(
          plan.projectHeading.map(({ id, headingId }) => [id, headingId]),
        );
        const touched = new Set<string>([
          ...headingByProject.keys(),
          ...projectPosition.keys(),
        ]);
        for (const projectId of touched) {
          const patch: Record<string, unknown> = {};
          if (headingByProject.has(projectId)) patch.headingId = headingByProject.get(projectId);
          const position = projectPosition.get(projectId);
          if (position) patch.position = position;
          await batch.write('project', projectId, patch);
        }
      }
    });
  }

  async remove(userId: string, id: string) {
    return this.hub.writeAsHub(userId, async (batch) => {
      await this.requireHeading(batch, userId, id);

      // 其下直接任务与项目（含项目内任务）进 Trash（规则见 domain planHeadingDelete / planHeadingProjectsDelete）
      const [directTasks, headingProjects] = await Promise.all([
        batch.tx.task.findMany({
          where: { userId, headingId: id },
          select: { id: true, status: true, trashedAt: true },
        }),
        batch.tx.project.findMany({
          where: { userId, headingId: id },
          select: { id: true, trashedAt: true },
        }),
      ]);
      const projectTasks =
        headingProjects.length > 0
          ? await batch.tx.task.findMany({
              where: { userId, projectId: { in: headingProjects.map((p) => p.id) } },
              select: { id: true, projectId: true, trashedAt: true },
            })
          : [];
      const trashedAt = new Date();
      const nowIso = trashedAt.toISOString();
      for (const task of planHeadingDelete(nowIso, directTasks)) {
        await batch.write('task', task.id, toWireFields(task.patch));
      }
      const projectPlan = planHeadingProjectsDelete(nowIso, headingProjects, projectTasks);
      for (const project of projectPlan.projects) {
        await batch.write('project', project.id, toWireFields(project.patch));
      }
      for (const task of projectPlan.tasks) {
        await batch.write('task', task.id, toWireFields(task.patch));
      }
      await batch.delete('project-heading', [id]);
      return { id, trashedAt };
    });
  }
}
