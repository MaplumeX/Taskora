import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  countProjectTasks,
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
  planReorder,
  positionBetween,
  projectMatchesView,
  projectReopenPatch,
  projectUpdatePutsBack,
  repeatDerivationTarget,
  sortForView,
  topologicalTaskOrder,
  type ProjectContentsSource,
  type RepeatProjectCopy,
} from '@taskora/engine';
import { ProjectStatus } from '@taskora/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SyncHubService, type HubWriteBatch } from '../sync/sync-hub.service';
import { parseGraphPosition, parseRepeatRule, withRepeatRuleDto } from '../tasks/task-dto.mapper';
import { sortByPosition } from '../common/position-order';
import { calendarContextFor, countedTasksOf, edgePositions, toWireFields } from '../common/domain-storage';
import { parseReviewInterval, withReviewDto } from '../common/review-dto';
import { userCalendarZones, userReviewSettings } from '../users/account-time-zone';
import { CompleteProjectDto, CreateProjectDto, UpdateProjectDto } from './dto/projects.dto';

/** 派生路径需要的 Project 行形状（含标签关系）。 */
type ProjectRowWithTags = Prisma.ProjectGetPayload<{ include: { tags: true } }>;

/**
 * 项目的 REST 写路径。领域规则（bucket、计划、完成、Trash 级联、进度
 * 计数）来自 @taskora/engine 的 domain 纯函数，与设备的 Engine 后端共用
 * （local-first-v3 issue 04）；写入经 Sync Hub 的合并器（虚拟设备 0，
 * issue 05）。
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: SyncHubService,
  ) {}

  private async requireProject(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({ where: { id, userId } });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  /** 校验项目要挂入的区域分组：必须属于当前用户、无 projectId 且归属目标 Area。 */
  private async assertAreaHeading(
    tx: Pick<Prisma.TransactionClient, 'projectHeading'>,
    userId: string,
    areaId: string | null,
    headingId: string | null | undefined,
  ): Promise<void> {
    if (!headingId) return;
    if (!areaId) {
      throw new BadRequestException('Project heading requires an area');
    }
    const heading = await tx.projectHeading.findFirst({
      where: { id: headingId, userId },
      select: { projectId: true, areaId: true },
    });
    if (!heading || heading.projectId !== null || heading.areaId !== areaId) {
      throw new BadRequestException('Heading does not belong to target area');
    }
  }

  /**
   * 活跃项目落入已归档区域分组时自动取消归档该分组（See ADR 2026-12-15-area-heading-projects）。
   */
  private async reactivateAreaHeading(
    batch: HubWriteBatch,
    userId: string,
    state: { status: unknown; trashedAt: unknown; headingId: string | null },
  ): Promise<void> {
    if (state.status !== ProjectStatus.ACTIVE || state.trashedAt != null || !state.headingId) {
      return;
    }
    const heading = await batch.tx.projectHeading.findFirst({
      where: { id: state.headingId, userId },
      select: { status: true },
    });
    const plan = planProjectParentReactivation({
      status: state.status,
      trashedAt: state.trashedAt,
      heading,
    });
    if (plan.heading) {
      await batch.write('project-heading', state.headingId, toWireFields(plan.heading));
    }
  }

  /** 一批项目的进度计数（规则见 domain countProjectTasks）。 */
  private async counts(userId: string, projectIds: string[]) {
    return countProjectTasks(projectIds, await countedTasksOf(this.prisma, userId, projectIds));
  }

  private async withCounts<
    T extends {
      id: string;
      repeatRule: string | null;
      reviewInterval: string | null;
      tags: Array<{ tag: unknown }>;
    },
  >(userId: string, project: T) {
    const { total, completed } = (await this.counts(userId, [project.id])).get(project.id)!;
    return {
      ...withReviewDto(withRepeatRuleDto(project)),
      tags: project.tags.map((pt) => pt.tag),
      taskTotalCount: total,
      taskCompletedCount: completed,
    };
  }

  async create(userId: string, dto: CreateProjectDto) {
    const { zones, review } = await userReviewSettings(this.prisma, userId);
    const fields = planProjectCreate(dto, zones, review);
    const id = randomUUID();
    const created = await this.hub.writeAsHub(userId, async (batch) => {
      await this.assertAreaHeading(batch.tx, userId, fields.areaId, fields.headingId);
      // 新项目排在末尾
      const { last } = await edgePositions(batch.tx, 'Project', userId);
      await batch.write('project', id, {
        ...toWireFields(fields),
        position: positionBetween(last, null),
      });
      await this.reactivateAreaHeading(batch, userId, {
        status: fields.status,
        trashedAt: fields.trashedAt,
        headingId: fields.headingId,
      });
      return batch.tx.project.findUniqueOrThrow({
        where: { id },
        include: { tags: { include: { tag: true } } },
      });
    });
    return {
      ...withReviewDto(withRepeatRuleDto(created)),
      tags: created.tags.map((pt) => pt.tag),
      taskTotalCount: 0,
      taskCompletedCount: 0,
    };
  }

  async findAll(userId: string, view?: 'active' | 'all' | 'logged') {
    // 软删除（trashedAt != null）的项目不进入常规列表，仅在废纸篓 feed 中展示
    const projects = await this.prisma.project.findMany({
      where: {
        userId,
        trashedAt: null,
        ...(view === 'active' || view === 'all' ? { status: ProjectStatus.ACTIVE } : {}),
        ...(view === 'logged' ? { status: ProjectStatus.COMPLETED } : {}),
      },
      include: { tags: { include: { tag: true } } },
    });

    let ordered = sortByPosition(projects);
    if (view === 'logged') {
      const context = await calendarContextFor(this.prisma, userId);
      const logged = projects.filter((p) => projectMatchesView(p, 'logbook', context));
      ordered = sortForView(logged, 'logbook', (p) => p.completedAt);
    }

    const counts = await this.counts(
      userId,
      ordered.map((p) => p.id),
    );
    // 按有效 Position 排序（Logged Projects 按了结时间倒序，与桌面端副本同一口径）
    return ordered.map((p) => {
      const { total, completed } = counts.get(p.id)!;
      return {
        ...withReviewDto(withRepeatRuleDto(p)),
        tags: p.tags.map((pt) => pt.tag),
        taskTotalCount: total,
        taskCompletedCount: completed,
      };
    });
  }

  async findOne(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, userId },
      include: { tags: { include: { tag: true } } },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return this.withCounts(userId, project);
  }

  async update(userId: string, id: string, dto: UpdateProjectDto) {
    const existing = await this.requireProject(userId, id);
    const { zones, review } = await userReviewSettings(this.prisma, userId);
    const patch = planProjectUpdate(
      {
        ...existing,
        repeatRule: parseRepeatRule(existing.repeatRule),
        reviewInterval: parseReviewInterval(existing.reviewInterval),
      },
      dto,
      zones,
      review,
    );
    // Trash 中改日期 / 区域 / 标签等即放回，级联同 restore
    const restore =
      existing.trashedAt != null && projectUpdatePutsBack(dto)
        ? planProjectRestore(
            existing.trashedAt,
            await this.prisma.task.findMany({
              where: { projectId: id, userId, trashedAt: { not: null } },
              select: { id: true, trashedAt: true },
            }),
          )
        : null;
    const updated = await this.hub.writeAsHub(userId, async (batch) => {
      const nextAreaId = patch.areaId !== undefined ? patch.areaId : existing.areaId;
      const nextHeadingId = patch.headingId !== undefined ? patch.headingId : existing.headingId;
      if (patch.headingId !== undefined) {
        await this.assertAreaHeading(batch.tx, userId, nextAreaId, patch.headingId);
      }
      // 全量 set 语义：tagIds 传 undefined 不动；传数组则整组替换
      await batch.write('project', id, toWireFields({ ...patch, ...restore?.project }));
      for (const task of restore?.tasks ?? []) {
        await batch.write('task', task.id, toWireFields(task.patch));
      }
      await this.reactivateAreaHeading(batch, userId, {
        status: existing.status,
        trashedAt: restore ? null : existing.trashedAt,
        headingId: nextHeadingId,
      });
      return batch.tx.project.findUniqueOrThrow({
        where: { id },
        include: { tags: { include: { tag: true } } },
      });
    });
    return this.withCounts(userId, updated);
  }

  async remove(userId: string, id: string) {
    await this.requireProject(userId, id);
    const now = new Date();
    const tasks = await this.prisma.task.findMany({
      where: { projectId: id, userId },
      select: { id: true, trashedAt: true },
    });
    const plan = planProjectTrash(now.toISOString(), tasks);
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(plan.project));
      for (const task of plan.tasks) await batch.write('task', task.id, toWireFields(task.patch));
    });
    return { id, trashedAt: now };
  }

  async restore(userId: string, id: string) {
    const existing = await this.requireProject(userId, id);
    const tasks = await this.prisma.task.findMany({
      where: { projectId: id, userId, trashedAt: { not: null } },
      select: { id: true, trashedAt: true },
    });
    const plan = planProjectRestore(existing.trashedAt, tasks);
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(plan.project));
      for (const task of plan.tasks) await batch.write('task', task.id, toWireFields(task.patch));
      await this.reactivateAreaHeading(batch, userId, {
        status: existing.status,
        trashedAt: null,
        headingId: existing.headingId,
      });
    });
    return { id, trashedAt: null };
  }

  /**
   * 完成项目（recurring-projects spec）：settleRemaining 给出时一并了结
   * 剩余任务；带重复规则时代为派生下一轮（web 无本地副本，同任务的
   * REST 派生，ADR 2026-09-23-deterministic-repeat-instance-ids）。已完成的再次完成不改写、不二次派生。
   */
  async complete(userId: string, id: string, dto: CompleteProjectDto = {}) {
    const existing = await this.prisma.project.findFirst({
      where: { id, userId },
      include: { tags: true },
    });
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    const tasks = await this.prisma.task.findMany({
      where: { projectId: id, userId },
      include: { tags: true, blockedBy: { select: { dependsOnTaskId: true } } },
    });
    const completedAt = new Date().toISOString();
    const plan = planProjectComplete(existing.status, completedAt, tasks, dto.settleRemaining);
    if (!plan) return this.findOne(userId, id);
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(plan.project));
      for (const task of plan.tasks) await batch.write('task', task.id, toWireFields(task.patch));
      if (plan.deriveRepeat) {
        await this.deriveRepeatProject(batch, userId, existing, tasks, completedAt);
      }
    });
    return this.findOne(userId, id);
  }

  /**
   * 重复项目服务端派生（规则见 domain planRepeatProjectInstance）：与设备
   * 派生产出同一组确定性 id，经 hub 字段级 LWW 收敛。parent / tasks 取完成
   * 前的状态。
   */
  private async deriveRepeatProject(
    batch: HubWriteBatch,
    userId: string,
    parent: ProjectRowWithTags,
    tasks: ReadonlyArray<
      Prisma.TaskGetPayload<{
        include: { tags: true; blockedBy: { select: { dependsOnTaskId: true } } };
      }>
    >,
    completedAt: string | null,
  ): Promise<string | null> {
    const repeatRule = parseRepeatRule(parent.repeatRule);
    if (!repeatRule) return null; // 非重复项目：不必查账号时区
    const { zones, review } = await userReviewSettings(this.prisma, userId);
    const plan = planRepeatProjectInstance(
      {
        id: parent.id,
        title: parent.title,
        notes: parent.notes,
        scheduledDate: parent.scheduledDate,
        occurrenceDate: parent.occurrenceDate,
        dueDate: parent.dueDate,
        repeatRule,
        reviewInterval: parseReviewInterval(parent.reviewInterval),
        viewMode: parent.viewMode,
        areaId: parent.areaId,
        headingId: parent.headingId,
        tagIds: parent.tags.map((pt) => pt.tagId),
      },
      completedAt,
      zones,
      review,
    );
    if (!plan) return null;
    const linked = await batch.tx.project.findFirst({
      where: { userId, repeatSourceId: parent.id, trashedAt: null },
      select: { id: true },
    });
    const plannedRow = await batch.tx.project.findFirst({
      where: { id: plan.id, userId },
      select: { trashedAt: true },
    });
    const compacted =
      !plannedRow &&
      (await batch.tx.compactedEntity.findFirst({
        where: { userId, entity: 'project', entityId: plan.id },
        select: { entityId: true },
      })) !== null;
    const target = repeatDerivationTarget({
      hasLinkedInstance: linked !== null,
      plannedId: plannedRow
        ? plannedRow.trashedAt
          ? 'trashed'
          : 'live'
        : compacted
          ? 'compacted'
          : 'absent',
    });
    if (target === 'skip') return null;
    const instanceId = target === 'planned' ? plan.id : randomUUID();

    // 侧边栏中紧跟来源项目
    const projects = sortByPosition(
      await batch.tx.project.findMany({
        where: { userId },
        select: { id: true, position: true },
      }),
    );
    const at = projects.findIndex((p) => p.id === parent.id);
    await batch.write('project', instanceId, {
      ...toWireFields(plan.project),
      position: positionBetween(projects[at]?.position ?? null, projects[at + 1]?.position ?? null),
    });
    await this.reactivateAreaHeading(batch, userId, {
      status: plan.project.status,
      trashedAt: plan.project.trashedAt,
      headingId: plan.project.headingId,
    });

    await this.writeProjectCopy(batch, parent.id, tasks, (children) =>
      plan.copyFor(instanceId, children),
    );
    return instanceId;
  }

  /**
   * 来源项目内容的整份复制（重复项目的下一轮与复制项目共用）：读出
   * Headings / Subtask / 附件，按 copy 生成的副本逐行写入。
   */
  private async writeProjectCopy(
    batch: HubWriteBatch,
    sourceId: string,
    tasks: ReadonlyArray<
      Prisma.TaskGetPayload<{
        include: { tags: true; blockedBy: { select: { dependsOnTaskId: true } } };
      }>
    >,
    copy: (children: ProjectContentsSource) => RepeatProjectCopy,
  ): Promise<void> {
    const taskIds = { in: tasks.map((task) => task.id) };
    const [headings, subtasks, attachments] = await Promise.all([
      batch.tx.projectHeading.findMany({ where: { projectId: sourceId } }),
      batch.tx.subtask.findMany({ where: { taskId: taskIds } }),
      batch.tx.attachment.findMany({ where: { taskId: taskIds } }),
    ]);
    const result = copy({
      headings,
      tasks: tasks.map((task) => ({
        ...task,
        repeatRule: parseRepeatRule(task.repeatRule),
        graphPosition: parseGraphPosition(task.graphPosition),
        tagIds: task.tags.map((tt) => tt.tagId),
        blockedByIds: task.blockedBy.map((edge) => edge.dependsOnTaskId),
      })),
      subtasks,
      attachments,
    });
    for (const { id, ...heading } of result.headings) {
      await batch.write('project-heading', id, heading);
    }
    // 前置任务先于后续任务写入，确保同事务内 TaskDependency 外键约束满足。
    // See ADR 2026-12-14-task-dependencies.
    for (const { id, ...task } of topologicalTaskOrder(result.tasks)) {
      await batch.write('task', id, toWireFields(task));
    }
    for (const { id, ...subtask } of result.subtasks) await batch.write('subtask', id, subtask);
    for (const { id, ...attachment } of result.attachments) {
      await batch.write('attachment', id, attachment);
    }
  }

  /**
   * 复制项目（Duplicate）：项目连同 Headings、任务、Subtask、附件整份复制，
   * 全部为未完成，侧边栏中紧跟来源项目（规则见 domain planProjectDuplicate）。
   */
  async duplicate(userId: string, id: string) {
    const source = await this.prisma.project.findFirst({
      where: { id, userId },
      include: { tags: true },
    });
    if (!source) {
      throw new NotFoundException('Project not found');
    }
    const { zones, review } = await userReviewSettings(this.prisma, userId);
    const plan = planProjectDuplicate(
      {
        ...source,
        repeatRule: parseRepeatRule(source.repeatRule),
        reviewInterval: parseReviewInterval(source.reviewInterval),
        tagIds: source.tags.map((pt) => pt.tagId),
      },
      zones,
      review,
    );
    const tasks = await this.prisma.task.findMany({
      where: { projectId: id, userId },
      include: { tags: true, blockedBy: { select: { dependsOnTaskId: true } } },
    });
    const copyId = randomUUID();
    await this.hub.writeAsHub(userId, async (batch) => {
      const projects = sortByPosition(
        await batch.tx.project.findMany({
          where: { userId },
          select: { id: true, position: true },
        }),
      );
      const at = projects.findIndex((p) => p.id === id);
      await batch.write('project', copyId, {
        ...toWireFields(plan.project),
        position: positionBetween(
          projects[at]?.position ?? null,
          projects[at + 1]?.position ?? null,
        ),
      });
      await this.reactivateAreaHeading(batch, userId, {
        status: plan.project.status,
        trashedAt: plan.project.trashedAt,
        headingId: plan.project.headingId,
      });
      await this.writeProjectCopy(batch, id, tasks, (children) => plan.copyFor(copyId, children));
    });
    return this.findOne(userId, copyId);
  }

  /** 标记已回顾：下次回顾日为今天加回顾间隔（规则见 domain planMarkReviewed）。 */
  async markReviewed(userId: string, id: string) {
    const existing = await this.requireProject(userId, id);
    const { review } = await userReviewSettings(this.prisma, userId);
    const patch = planMarkReviewed(
      { reviewInterval: parseReviewInterval(existing.reviewInterval) },
      'project',
      review,
    );
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(patch));
    });
    return this.findOne(userId, id);
  }

  async uncomplete(userId: string, id: string) {
    const existing = await this.requireProject(userId, id);
    // 只重开项目本身：已了结的任务与已派生的下一轮不动（recurring-projects spec）
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(projectReopenPatch()));
      await this.reactivateAreaHeading(batch, userId, {
        status: ProjectStatus.ACTIVE,
        trashedAt: existing.trashedAt,
        headingId: existing.headingId,
      });
    });
    return this.findOne(userId, id);
  }

  /**
   * 提前生成下一份（recurring-tasks-v4）：现在就写入完成时会派生的下一轮
   * （内容取当前这一轮，规则见 domain projectNextCopyBlock /
   * planRepeatProjectInstance），来源不变。不可生成 → 409。返回下一份。
   */
  async nextCopy(userId: string, id: string) {
    const existing = await this.prisma.project.findFirst({
      where: { id, userId },
      include: { tags: true },
    });
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    const [linked, tasks] = await Promise.all([
      this.prisma.project.findFirst({
        where: { userId, repeatSourceId: id, trashedAt: null },
        select: { id: true },
      }),
      this.prisma.task.findMany({
        where: { projectId: id, userId },
        include: { tags: true, blockedBy: { select: { dependsOnTaskId: true } } },
      }),
    ]);
    const now = new Date().toISOString();
    const zones = await userCalendarZones(this.prisma, userId);
    const source = { ...existing, repeatRule: parseRepeatRule(existing.repeatRule) };
    const block = projectNextCopyBlock(source, linked !== null, now, zones);
    if (block) throw new ConflictException(block);
    const copyId = await this.hub.writeAsHub(userId, async (batch) => {
      const instanceId = await this.deriveRepeatProject(
        batch,
        userId,
        existing,
        tasks,
        nextCopySettledAt(source, now, zones),
      );
      if (!instanceId) throw new ConflictException('next-exists');
      return instanceId;
    });
    return this.findOne(userId, copyId);
  }

  /**
   * 跳过本次（recurring-projects spec）：项目计划日期推进到下一次，项目内
   * 未了结任务的日期同步平移（规则见 domain planProjectRepeatSkip）。
   * 不可跳过 → 409，message 为原因（RepeatSkipBlock）。
   */
  async skip(userId: string, id: string) {
    const existing = await this.requireProject(userId, id);
    const [linked, tasks] = await Promise.all([
      this.prisma.project.findFirst({
        where: { userId, repeatSourceId: id, trashedAt: null },
        select: { id: true },
      }),
      this.prisma.task.findMany({ where: { projectId: id, userId } }),
    ]);
    const plan = planProjectRepeatSkip(
      { ...existing, repeatRule: parseRepeatRule(existing.repeatRule) },
      tasks,
      linked !== null,
      new Date().toISOString(),
      await userCalendarZones(this.prisma, userId),
    );
    if ('blocked' in plan) throw new ConflictException(plan.blocked);
    await this.hub.writeAsHub(userId, async (batch) => {
      await batch.write('project', id, toWireFields(plan.project));
      for (const task of plan.tasks) await batch.write('task', task.id, toWireFields(task.patch));
    });
    return this.findOne(userId, id);
  }

  async reorder(userId: string, orderedIds: string[]) {
    const owned = await this.prisma.project.findMany({
      where: { id: { in: orderedIds }, userId },
      select: { id: true, position: true },
    });
    const ownedSet = new Set(owned.map((p) => p.id));
    if (ownedSet.size !== orderedIds.length) {
      throw new NotFoundException('Project not found');
    }

    // 只给必须移动的行分配新 Position（与设备 Engine 后端同一口径）
    await this.hub.writeAsHub(userId, async (batch) => {
      for (const { id, patch } of planReorder(owned, orderedIds)) {
        await batch.write('project', id, patch);
      }
    });
  }
}
