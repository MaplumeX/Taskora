/**
 * 安卓桌面小组件的数据快照构建（packages/mobile/plugins/widgets 消费）。
 *
 * 将本地副本中未了结、未进 Trash 的 Task 与活跃 Project / Area / Tag、账号偏好
 * 及本地化文案打包为一份紧凑 JSON 推给原生 SharedPreferences。原生侧据此：
 * - 支持所有小组件实例（Today / Inbox / Upcoming / Project / Area / Tag）离线渲染与配置；
 * - 跨天按账号时区 00:00 自动重算 Today / Upcoming / 截止日期倒计时，无需唤醒 WebView；
 * - 预先按 Effective Tags + Nested Tags 展开 `matchedTagIds`，让原生侧 O(1) 判定命中。
 */

import { sortByEffectivePosition } from '@taskora/engine';
import {
  calendarDateKey,
  instantDateKey,
  isLaterProject,
  isTaskBlocked,
  ProjectStatus,
  TaskStatus,
  type AreaResponseDto,
  type ProjectResponseDto,
  type Start,
  type TagResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';
import type { Language, ThemeMode } from '@taskora/api';

export const WIDGET_SNAPSHOT_VERSION = 1;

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

export interface WidgetSnapshot {
  v: typeof WIDGET_SNAPSHOT_VERSION;
  timeZone: string;
  theme: ThemeMode;
  language: Language;
  labels: WidgetSnapshotLabels;
  projects: WidgetSnapshotProject[];
  areas: WidgetSnapshotArea[];
  tags: WidgetSnapshotTag[];
  tasks: WidgetSnapshotTask[];
}

export interface SubtaskProgress {
  total: number;
  done: number;
}

export interface WidgetSnapshotInput {
  tasks: readonly TaskResponseDto[];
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

  return {
    v: WIDGET_SNAPSHOT_VERSION,
    timeZone: input.timeZone,
    theme: input.theme,
    language: input.language,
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
  };
}
