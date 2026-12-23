/**
 * Project 的写入规则与 Trash 级联（形态约定见 tasks.ts 顶部）。
 */

import {
  HeadingStatus,
  ProjectStatus,
  ProjectViewMode,
  Start,
  TaskStatus,
  type CreateProjectDto,
  type RepeatRule,
  type ReviewInterval,
  type SettleRemainingTasks,
  type UpdateProjectDto,
} from '@taskora/shared';

import { normalizeRepeatRule } from '../repeat';
import { dateKeyOf, instantMs, type CalendarZones } from './calendar';
import { planOccurrenceDate } from './occurrence';
import {
  planReviewSchedule,
  planReviewUpdate,
  type ReviewContext,
  type ReviewUpdateBase,
} from './review';
import { resolveProjectStart } from './start';
import { taskTrashPatch, type TaskPatch } from './tasks';

export interface ProjectFields {
  title: string;
  notes: string | null;
  start: Start;
  scheduledDate: string | null;
  dueDate: string | null;
  /** 重复规则（recurring-projects spec）：仅有计划日期的项目可设。 */
  repeatRule: RepeatRule | null;
  /** 派生来源：派生出本项目的重复项目 id；非派生为 null。 */
  repeatSourceId: string | null;
  /** 出现日（recurring-tasks-v4）：与计划日期不同时才非空，见 domain/occurrence。 */
  occurrenceDate: string | null;
  /** 回顾间隔（Review Interval）。 */
  reviewInterval: ReviewInterval | null;
  /** 下次回顾日（日期键）。 */
  nextReviewDate: string | null;
  /** 上次回顾日（日期键）；null 为从未回顾。 */
  lastReviewedOn: string | null;
  /** Hide Later Items：项目页是否隐藏稍后项；新建不写（空即显示）。 */
  hideLaterItems?: boolean;
  /** Hide Blocked Items：项目页是否隐藏被阻塞项；新建不写（空即显示）。 */
  hideBlockedItems?: boolean;
  /** Board View：项目视图模式（LIST / BOARD）；新建不写或为 LIST（空即 LIST）。 */
  viewMode?: ProjectViewMode;
  status: ProjectStatus;
  completedAt: string | null;
  trashedAt: string | null;
  areaId: string | null;
  headingId: string | null;
  tagIds: string[];
}

export type ProjectPatch = Partial<ProjectFields>;

/** 将任意读取值规范化为 ProjectViewMode；空或非法值回退 LIST。 */
export function resolveProjectViewMode(value: unknown): ProjectViewMode {
  if (value === ProjectViewMode.BOARD) return ProjectViewMode.BOARD;
  if (value === ProjectViewMode.GRAPH) return ProjectViewMode.GRAPH;
  return ProjectViewMode.LIST;
}

export function planProjectCreate(
  input: CreateProjectDto,
  zones: CalendarZones,
  review: ReviewContext,
): ProjectFields {
  const start = resolveProjectStart(input.start);
  return {
    title: input.title,
    notes: input.notes ?? null,
    start,
    scheduledDate: start === Start.SOMEDAY ? null : dateKeyOf(input.scheduledDate, zones),
    dueDate: dateKeyOf(input.dueDate, zones),
    repeatRule: null,
    repeatSourceId: null,
    occurrenceDate: null,
    ...planReviewSchedule(review, 'project', input, zones),
    ...(input.viewMode !== undefined ? { viewMode: resolveProjectViewMode(input.viewMode) } : {}),
    status: ProjectStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    areaId: input.areaId ?? null,
    headingId: input.areaId ? (input.headingId ?? null) : null,
    tagIds: input.tagIds ?? [],
  };
}

export interface ProjectUpdateBase extends ReviewUpdateBase {
  start: unknown;
  scheduledDate: unknown;
  /** 现有区域与区域分组：换区域未显式指定新分组时自动清空 headingId。 */
  areaId?: unknown;
  headingId?: unknown;
  /** 现有重复规则与出现日：改期时推导出现日（recurring-tasks-v4）。 */
  repeatRule?: unknown;
  occurrenceDate?: unknown;
}

/**
 * 编辑项目：计划规则同任务（无提醒、无 Inbox）——设日期即 ANYTIME，SOMEDAY
 * 清除日期；没有日期时清除重复规则，有日期时规则写入前规范化、非法对象
 * 忽略；出现日同任务（planOccurrenceDate）。回顾设置见 planReviewUpdate。
 */
export function planProjectUpdate(
  existing: ProjectUpdateBase,
  input: UpdateProjectDto,
  zones: CalendarZones,
  review: ReviewContext,
): ProjectPatch {
  const patch: ProjectPatch = {};
  const schedulingChanged = input.start !== undefined || input.scheduledDate !== undefined;

  if (input.title !== undefined) patch.title = input.title;
  if (input.notes !== undefined) patch.notes = input.notes;
  const hadScheduledDate = dateKeyOf(existing.scheduledDate, zones) !== null;
  let scheduledDate =
    input.start === Start.SOMEDAY ? null : dateKeyOf(existing.scheduledDate, zones);
  if (input.scheduledDate !== undefined && input.start !== Start.SOMEDAY) {
    scheduledDate = dateKeyOf(input.scheduledDate, zones);
  }
  const start =
    scheduledDate != null ? Start.ANYTIME : resolveProjectStart(input.start ?? existing.start);
  if (schedulingChanged) {
    patch.start = start;
    patch.scheduledDate = scheduledDate;
  } else if (start !== existing.start) {
    patch.start = start;
  }
  if (scheduledDate == null) {
    // 仅在原日期被清除、原规则残留或显式传入时写 null，避免编辑无日期项目标题等无关字段时覆盖并发写入的 repeatRule。
    if (hadScheduledDate || existing.repeatRule != null || input.repeatRule !== undefined) {
      patch.repeatRule = null;
    }
  } else if (input.repeatRule !== undefined) {
    const normalized = normalizeRepeatRule(input.repeatRule);
    if (input.repeatRule === null || normalized !== null) patch.repeatRule = normalized;
  }
  Object.assign(
    patch,
    planOccurrenceDate(existing, input, scheduledDate, patch.repeatRule !== undefined, zones),
  );
  if (input.dueDate !== undefined) patch.dueDate = dateKeyOf(input.dueDate, zones);
  const existingAreaId = typeof existing.areaId === 'string' ? existing.areaId : null;
  const nextAreaId = input.areaId !== undefined ? input.areaId : existingAreaId;
  if (input.areaId !== undefined) patch.areaId = input.areaId;
  // Area Heading Projects: moving across Areas or clearing Area clears headingId unless explicitly supplied.
  // See ADR 2026-12-15-area-heading-projects.
  if (input.headingId !== undefined) {
    patch.headingId = nextAreaId ? input.headingId : null;
  } else if (input.areaId !== undefined && input.areaId !== existingAreaId) {
    patch.headingId = null;
  }
  if (input.tagIds !== undefined) patch.tagIds = input.tagIds;
  if (input.hideLaterItems !== undefined) patch.hideLaterItems = input.hideLaterItems;
  if (input.hideBlockedItems !== undefined) patch.hideBlockedItems = input.hideBlockedItems;
  if (input.viewMode !== undefined) patch.viewMode = resolveProjectViewMode(input.viewMode);
  Object.assign(patch, planReviewUpdate(existing, input, 'project', review, zones));
  return patch;
}

/**
 * 在 Trash 中编辑项目时是否隐式放回（规则同 taskUpdatePutsBack）：改计划、
 * 重复规则、截止日期、区域或标签即放回，调用方按 planProjectRestore 级联；
 * 只改标题 / 备注不放回。
 */
export function projectUpdatePutsBack(input: UpdateProjectDto): boolean {
  return (
    input.start !== undefined ||
    input.scheduledDate !== undefined ||
    input.repeatRule !== undefined ||
    input.dueDate !== undefined ||
    input.areaId !== undefined ||
    input.headingId !== undefined ||
    input.tagIds !== undefined
  );
}

/**
 * 活跃项目落入已归档区域分组时的父级重开规则（与任务对称）：
 * 已归档的 Area Heading 不允许存在未了结的活跃项目；项目处于 ACTIVE 且不在
 * Trash 时，联动取消归档该分组。
 * See ADR 2026-12-15-area-heading-projects.
 */
export function planProjectParentReactivation(input: {
  status: unknown;
  trashedAt: unknown;
  heading?: { status: unknown } | null;
}): { heading: { status: HeadingStatus; completedAt: null } | null } {
  if (input.status !== ProjectStatus.ACTIVE || input.trashedAt != null) {
    return { heading: null };
  }
  const heading =
    input.heading && input.heading.status === HeadingStatus.COMPLETED
      ? { status: HeadingStatus.ACTIVE, completedAt: null as null }
      : null;
  return { heading };
}

export function projectCompletePatch(now: string): ProjectPatch {
  return { status: ProjectStatus.COMPLETED, completedAt: now };
}

export interface ProjectCompleteTask {
  id: string;
  status: unknown;
  trashedAt: unknown;
}

/**
 * 完成项目（recurring-projects spec）：项目写 COMPLETED；给出
 * settleRemaining 时，项目内未了结、未进 Trash 的任务一并以同一了结时间
 * 完成 / 取消（清除提醒，Things 3 的「剩余任务」询问）。整体收尾不派生
 * 任务的 Repeat Instance——实例会落进已完成的项目（同 planHeadingArchive）。
 * 已完成的项目再次完成（双击 / 重试）返回 null：刷新完成时间会让
 * 「按完成日期」的规则算出另一个实例。
 */
export function planProjectComplete(
  currentStatus: unknown,
  now: string,
  tasks: readonly ProjectCompleteTask[],
  settleRemaining?: SettleRemainingTasks,
): {
  project: ProjectPatch;
  tasks: Array<{ id: string; patch: TaskPatch }>;
  deriveRepeat: boolean;
} | null {
  if (currentStatus === ProjectStatus.COMPLETED) return null;
  const status =
    settleRemaining === 'completed'
      ? TaskStatus.COMPLETED
      : settleRemaining === 'cancelled'
        ? TaskStatus.CANCELLED
        : null;
  return {
    project: projectCompletePatch(now),
    tasks:
      status === null
        ? []
        : tasks
            .filter((task) => task.status === TaskStatus.ACTIVE && task.trashedAt == null)
            .map((task) => ({
              id: task.id,
              patch: { status, settledAt: now, reminderTime: null },
            })),
    deriveRepeat: true,
  };
}

export function projectReopenPatch(): ProjectPatch {
  return { status: ProjectStatus.ACTIVE, completedAt: null };
}

export interface TrashableTask {
  id: string;
  trashedAt: unknown;
}

/**
 * 项目进 Trash：项目与其下仍在外面的任务拿到同一个时间戳（恢复时据此
 * 认出「随项目一起进去的」）。已经在 Trash 里的任务不动——改写它们的
 * 时间戳会让恢复项目时把它们也捡回来。
 */
export function planProjectTrash(
  now: string,
  tasks: readonly TrashableTask[],
): { project: ProjectPatch; tasks: Array<{ id: string; patch: TaskPatch }> } {
  return {
    project: { trashedAt: now },
    tasks: tasks
      .filter((task) => task.trashedAt == null)
      .map((task) => ({ id: task.id, patch: taskTrashPatch(now) })),
  };
}

/**
 * 删除区域：区域本身物理删除（Delete Request），其下的项目与任务进 Trash
 * （可放回，放回后不再归属任何区域）。项目连同其下任务按 planProjectTrash
 * 级联；直接归属区域的任务单独进 Trash。已经在 Trash 里的不动。
 */
export function planAreaDelete(
  now: string,
  projects: readonly TrashableTask[],
  tasks: ReadonlyArray<TrashableTask & { projectId: unknown }>,
): {
  projects: Array<{ id: string; patch: ProjectPatch }>;
  tasks: Array<{ id: string; patch: TaskPatch }>;
} {
  const liveProjects = projects.filter((project) => project.trashedAt == null);
  const liveProjectIds = new Set(liveProjects.map((project) => project.id));
  return {
    projects: liveProjects.map((project) => ({ id: project.id, patch: { trashedAt: now } })),
    tasks: tasks
      .filter(
        (task) =>
          task.trashedAt == null &&
          // 已在 Trash 的项目下的任务随那个项目，不单独进 Trash
          (task.projectId == null ||
            (typeof task.projectId === 'string' && liveProjectIds.has(task.projectId))),
      )
      .map((task) => ({ id: task.id, patch: taskTrashPatch(now) })),
  };
}

/**
 * 项目恢复：只捡回与项目同一时刻进 Trash 的任务；项目进 Trash 前后
 * 单独删掉的任务保持原状。时间戳按时刻比较（两端存储形态不同）。
 */
export function planProjectRestore(
  projectTrashedAt: unknown,
  tasks: readonly TrashableTask[],
): { project: ProjectPatch; tasks: Array<{ id: string; patch: TaskPatch }> } {
  const cascadeMs = instantMs(projectTrashedAt);
  return {
    project: { trashedAt: null },
    tasks:
      cascadeMs === null
        ? []
        : tasks
            .filter((task) => instantMs(task.trashedAt) === cascadeMs)
            .map((task) => ({ id: task.id, patch: { trashedAt: null } })),
  };
}

/**
 * 清空 Trash：物理删除 Trash 里的任务与项目，以及 Trash 里项目下的
 * 全部任务（不论任务自身是否在 Trash）。Subtask / 分组随父实体级联。
 */
export function planEmptyTrash(
  projects: ReadonlyArray<{ id: string; trashedAt: unknown }>,
  tasks: ReadonlyArray<{ id: string; projectId: unknown; trashedAt: unknown }>,
): { taskIds: string[]; projectIds: string[] } {
  const projectIds = projects.filter((project) => project.trashedAt != null).map((p) => p.id);
  const trashedProjects = new Set(projectIds);
  const taskIds = tasks
    .filter(
      (task) =>
        task.trashedAt != null ||
        (typeof task.projectId === 'string' && trashedProjects.has(task.projectId)),
    )
    .map((task) => task.id);
  return { taskIds, projectIds };
}
