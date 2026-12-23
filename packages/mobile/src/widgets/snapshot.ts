/**
 * 安卓桌面小组件的数据快照构建（packages/mobile/plugins/widgets 消费）。
 *
 * 将本地副本中未了结、未进 Trash 的 Task 与活跃 Project / Area / Tag、账号偏好
 * 及本地化文案打包为一份紧凑 JSON 推给原生 SharedPreferences。原生侧据此：
 * - 支持所有小组件实例（Today / Inbox / Upcoming / Project / Area / Tag）离线渲染与配置；
 * - 跨天按账号时区 00:00 自动重算 Today / Upcoming / 截止日期倒计时，无需唤醒 WebView；
 * - 预先按 Effective Tags + Nested Tags 展开 `matchedTagIds`，让原生侧 O(1) 判定命中。
 */

import { buildRepeatPreviews, sortByEffectivePosition } from '@taskora/engine';
import {
  addCalendarDays,
  calendarDateKey,
  instantDateKey,
  isLaterProject,
  isTaskBlocked,
  ProjectStatus,
  TaskStatus,
  type AreaResponseDto,
  type CalendarColor,
  type CalendarEventDto,
  type ProjectResponseDto,
  type Start,
  type TagResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';
import {
  groupCalendarEventsByDay,
  type Language,
  type ThemeMode,
  type WeekStartsOn,
} from '@taskora/api';

export const WIDGET_SNAPSHOT_VERSION = 1;

/** 日历小组件纳入已了结任务的日期窗口（以今天为中心前后各 180 天，避免历史日志撑大快照）。 */
const CALENDAR_SETTLED_WINDOW_DAYS = 180;

/**
 * 日历小组件拉取与展开外部日程（Calendar Event）的日期窗口：
 * 覆盖前 2 个月至后 4 个月的完整 6 周月网格（含跨月首尾填充日）。
 */
export function calendarWidgetEventWindow(todayKey: string): [string, string] {
  const [y, m] = todayKey.split('-').map(Number);
  const startMonth = new Date(Date.UTC(y, m - 1 - 2, 1));
  const endMonth = new Date(Date.UTC(y, m - 1 + 5, 0)); // +4 个月的最后一天
  const fmt = (d: Date) =>
    `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return [addCalendarDays(fmt(startMonth), -7), addCalendarDays(fmt(endMonth), 7)];
}

export interface WidgetSnapshotLabels {
  today: string;
  inbox: string;
  upcoming: string;
  empty: string;
  signedOut: string;
  missingSource: string;
  configureTitle: string;
  sectionBuckets: string;
  sectionProjects: string;
  sectionAreas: string;
  sectionTags: string;
  dueToday: string;
  dueTomorrow: string;
  dueDaysLeft: string;
  dueOverdue: string;
  addTask: string;
  calendar: string;
  calendarToday: string;
  calendarPrevious: string;
  calendarNext: string;
}

export interface WidgetSnapshotProject {
  id: string;
  title: string;
  areaId: string | null;
  later: boolean;
}

export interface WidgetSnapshotArea {
  id: string;
  title: string;
}

export interface WidgetSnapshotTag {
  id: string;
  title: string;
  color: string | null;
  parentId: string | null;
}

export interface WidgetSnapshotTask {
  id: string;
  title: string;
  start: Start;
  scheduledDate: string | null;
  dueDate: string | null;
  reminderTime: string | null;
  projectId: string | null;
  projectTitle: string | null;
  areaId: string | null;
  areaTitle: string | null;
  effectiveAreaId: string | null;
  inLaterProject: boolean;
  matchedTagIds: string[];
  subtasksTotal: number;
  subtasksDone: number;
  hasNotes: boolean;
  hasRepeat: boolean;
  hasAttachments: boolean;
  blocked: boolean;
}

/** 日历小组件展示的已了结（Completed / Cancelled）计划日期任务。 */
export interface WidgetSnapshotSettledTask {
  id: string;
  title: string;
  scheduledDate: string;
  status: 'COMPLETED' | 'CANCELLED';
}

/** 日历小组件展示的外部订阅日程（已按账号时区展开到每一天，排在任务之前）。 */
export interface WidgetSnapshotCalendarEvent {
  id: string;
  title: string;
  date: string;
  color: CalendarColor;
}

/** 日历小组件展示的重复下次预告（Repeat Preview，排在任务之后）。 */
export interface WidgetSnapshotRepeatPreview {
  sourceTaskId: string;
  title: string;
  date: string;
}

export interface WidgetSnapshot {
  v: typeof WIDGET_SNAPSHOT_VERSION;
  timeZone: string;
  theme: ThemeMode;
  language: Language;
  weekStartsOn: WeekStartsOn;
  labels: WidgetSnapshotLabels;
  projects: WidgetSnapshotProject[];
  areas: WidgetSnapshotArea[];
  tags: WidgetSnapshotTag[];
  tasks: WidgetSnapshotTask[];
  calendarSettledTasks: WidgetSnapshotSettledTask[];
  calendarEvents: WidgetSnapshotCalendarEvent[];
  repeatPreviews: WidgetSnapshotRepeatPreview[];
}

export interface SubtaskProgress {
  total: number;
  done: number;
}

export interface WidgetSnapshotInput {
  tasks: readonly TaskResponseDto[];
  /** 全部未进 Trash、带计划日期的任务（含已了结），供日历小组件渲染已了结色块与重复下次预告。 */
  scheduledTasks?: readonly TaskResponseDto[];
  /** 全部未进 Trash、带 repeatSourceId 的派生任务（含清除计划日期后的实例），防止重复预告误显。 */
  repeatLinkedTasks?: readonly TaskResponseDto[];
  /** 当前窗口内启用订阅的日程（Calendar Event），离线或无订阅时为空。 */
  calendarEvents?: readonly CalendarEventDto[];
  projects: readonly ProjectResponseDto[];
  areas: readonly AreaResponseDto[];
  tags: readonly TagResponseDto[];
  subtasksByTaskId?: ReadonlyMap<string, SubtaskProgress>;
  attachmentTaskIds?: ReadonlySet<string>;
  taskDependenciesEnabled?: boolean;
  timeZone: string;
  legacyDateTimeZone: string;
  theme: ThemeMode;
  language: Language;
  weekStartsOn?: WeekStartsOn;
  labels: WidgetSnapshotLabels;
  now?: Date;
}

/** 展开有效 Tag 及其所有祖先 Tag id，便于原生侧 O(1) 判定子树命中。 */
function expandTagAncestors(
  seedIds: Iterable<string>,
  parentById: ReadonlyMap<string, string | null>,
): string[] {
  const result = new Set<string>();
  for (const seed of seedIds) {
    let cur: string | null | undefined = seed;
    while (cur && !result.has(cur)) {
      result.add(cur);
      cur = parentById.get(cur) ?? null;
    }
  }
  return Array.from(result);
}

export function buildWidgetSnapshot(input: WidgetSnapshotInput): WidgetSnapshot {
  const now = input.now ?? new Date();
  const todayKey = instantDateKey(now, input.timeZone);

  const sortedAreas = sortByEffectivePosition(input.areas);
  const sortedTags = sortByEffectivePosition(input.tags);
  const activeProjects = sortByEffectivePosition(
    input.projects.filter((p) => p.status === ProjectStatus.ACTIVE && p.trashedAt == null),
  );

  const areaById = new Map(sortedAreas.map((a) => [a.id, a]));
  const allProjectsById = new Map(input.projects.map((p) => [p.id, p]));
  const tagParentById = new Map<string, string | null>(
    sortedTags.map((tag) => [tag.id, tag.parentId ?? null]),
  );

  const snapshotProjects: WidgetSnapshotProject[] = activeProjects.map((project) => ({
    id: project.id,
    title: project.title,
    areaId: project.areaId ?? null,
    later: isLaterProject(project, todayKey, input.legacyDateTimeZone),
  }));
  const laterProjectIds = new Set(
    snapshotProjects.filter((project) => project.later).map((project) => project.id),
  );

  const activeTasks = sortByEffectivePosition(
    input.tasks.filter((task) => task.status === TaskStatus.ACTIVE && task.trashedAt == null),
  );

  const snapshotTasks: WidgetSnapshotTask[] = activeTasks.map((task) => {
    const project = task.projectId ? allProjectsById.get(task.projectId) : undefined;
    const directArea = task.areaId ? areaById.get(task.areaId) : undefined;
    const effectiveAreaId = project?.areaId ?? task.areaId ?? null;
    const area = effectiveAreaId ? areaById.get(effectiveAreaId) : undefined;

    const effectiveTagSeeds = new Set<string>();
    for (const tag of task.tags ?? []) effectiveTagSeeds.add(tag.id);
    for (const tag of project?.tags ?? []) effectiveTagSeeds.add(tag.id);
    for (const tag of area?.tags ?? []) effectiveTagSeeds.add(tag.id);

    const subtaskProgress = input.subtasksByTaskId?.get(task.id);
    const subtasksTotal = subtaskProgress?.total ?? task.subtasks?.length ?? 0;
    const subtasksDone =
      subtaskProgress?.done ??
      (task.subtasks?.filter((s) => s.status === TaskStatus.COMPLETED).length ?? 0);
    const hasAttachments = Boolean(
      input.attachmentTaskIds?.has(task.id) || (task.attachments?.length ?? 0) > 0,
    );

    return {
      id: task.id,
      title: task.title,
      start: task.start,
      scheduledDate: task.scheduledDate
        ? calendarDateKey(task.scheduledDate, input.legacyDateTimeZone)
        : null,
      dueDate: task.dueDate ? calendarDateKey(task.dueDate, input.legacyDateTimeZone) : null,
      reminderTime: task.reminderTime ?? null,
      projectId: task.projectId ?? null,
      projectTitle: project?.title ?? null,
      areaId: task.areaId ?? null,
      areaTitle: directArea?.title ?? null,
      effectiveAreaId,
      inLaterProject: task.projectId ? laterProjectIds.has(task.projectId) : false,
      matchedTagIds: expandTagAncestors(effectiveTagSeeds, tagParentById),
      subtasksTotal,
      subtasksDone,
      hasNotes: Boolean(task.notes?.trim()),
      hasRepeat: Boolean(task.repeatRule),
      hasAttachments,
      blocked: Boolean(input.taskDependenciesEnabled && isTaskBlocked(task)),
    };
  });

  // 日历小组件数据：已了结的计划日期任务（前后 180 天）、重复下次预告、外部订阅日程。
  const scheduledSource = input.scheduledTasks ?? input.tasks;
  const nonTrashedScheduled = sortByEffectivePosition(
    scheduledSource.filter((task) => task.trashedAt == null && task.scheduledDate != null),
  );
  const settledFrom = addCalendarDays(todayKey, -CALENDAR_SETTLED_WINDOW_DAYS);
  const settledTo = addCalendarDays(todayKey, CALENDAR_SETTLED_WINDOW_DAYS);
  const calendarSettledTasks: WidgetSnapshotSettledTask[] = [];
  for (const task of nonTrashedScheduled) {
    if (task.status !== TaskStatus.COMPLETED && task.status !== TaskStatus.CANCELLED) continue;
    const dateKey = calendarDateKey(task.scheduledDate!, input.legacyDateTimeZone);
    if (dateKey < settledFrom || dateKey > settledTo) continue;
    calendarSettledTasks.push({
      id: task.id,
      title: task.title,
      scheduledDate: dateKey,
      status: task.status,
    });
  }

  // 合并全部未进 Trash 的任务（含清除计划日期后的 Next Copy 派生实例），避免预告误显。
  const previewCandidates = Array.from(
    new Map(
      [...nonTrashedScheduled, ...input.tasks, ...(input.repeatLinkedTasks ?? [])]
        .filter((task) => task.trashedAt == null)
        .map((task) => [task.id, task]),
    ).values(),
  );
  const repeatPreviews: WidgetSnapshotRepeatPreview[] = buildRepeatPreviews(previewCandidates, {
    timeZone: input.timeZone,
    legacyDateTimeZone: input.legacyDateTimeZone,
    now,
  }).map((preview) => ({
    sourceTaskId: preview.sourceTaskId,
    title: preview.title,
    date: preview.dateKey,
  }));

  const calendarEvents: WidgetSnapshotCalendarEvent[] = [];
  if (input.calendarEvents && input.calendarEvents.length > 0) {
    const [eventsFrom, eventsTo] = calendarWidgetEventWindow(todayKey);
    const byDay = groupCalendarEventsByDay(
      input.calendarEvents,
      eventsFrom,
      eventsTo,
      input.timeZone,
    );
    const sortedDays = Array.from(byDay.keys()).sort();
    for (const day of sortedDays) {
      for (const entry of byDay.get(day) ?? []) {
        calendarEvents.push({
          id: entry.event.id,
          title: entry.event.title,
          date: day,
          color: entry.event.color,
        });
      }
    }
  }

  return {
    v: WIDGET_SNAPSHOT_VERSION,
    timeZone: input.timeZone,
    theme: input.theme,
    language: input.language,
    weekStartsOn: input.weekStartsOn ?? 1,
    labels: input.labels,
    projects: snapshotProjects,
    areas: sortedAreas.map((area) => ({ id: area.id, title: area.title })),
    tags: sortedTags.map((tag) => ({
      id: tag.id,
      title: tag.title,
      color: tag.color ?? null,
      parentId: tag.parentId ?? null,
    })),
    tasks: snapshotTasks,
    calendarSettledTasks,
    calendarEvents,
    repeatPreviews,
  };
}
