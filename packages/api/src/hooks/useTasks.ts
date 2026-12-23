import { useMemo } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { QueryCacheFacade } from '../engine/live-queries';
import {
  hidesTasksInLoggedProjects,
  planSequentialChain,
  resolveTaskStart,
  taskMatchesView,
  taskUpdatePutsBack,
  type ViewContext,
} from '@taskora/engine';
import {
  hidesTasksInLaterProjects,
  normalizeTaskGraphPosition,
  Start,
  TaskStatus,
} from '@taskora/shared';
import type {
  CreateSubtaskDto,
  CreateTaskDto,
  FeedItem,
  FeedOrderItem,
  FeedView,
  ProjectResponseDto,
  SubtaskResponseDto,
  TagResponseDto,
  TaskFeedItem,
  TaskGraphPosition,
  TaskResponseDto,
  UpdateSubtaskDto,
  UpdateTaskDto,
} from '@taskora/shared';

import {
  cancelSubtask,
  cancelTask,
  completeSubtask,
  completeTask,
  convertTaskToProject,
  createSubtask,
  createTask,
  deleteSubtask,
  deleteTask,
  duplicateTask,
  getTask,
  getTasks,
  reorderFeed,
  reorderSubtasks,
  reorderTasks,
  restoreTask,
  searchTasks,
  skipTask,
  createNextCopy,
  type TaskQuery,
  uncancelSubtask,
  uncancelTask,
  uncompleteSubtask,
  uncompleteTask,
  updateSubtask,
  updateTask,
  updateTaskGraphPositions,
} from '@/api/tasks.api';
import {
  type CacheSnapshot,
  cancelRoots,
  refreshAfterWrite,
  restoreSnapshot,
  snapshotRoots,
  useQueryCache,
} from './cache-patches';
import { useDebouncedValue } from './useDebouncedValue';
import { useLiveQueryMode, useReplicaQuery } from './useEngineQuery';
import { useFeatureEnabled } from './useFeatureEnabled';
import { markNewInTodaySeen } from './useNewInToday';
import { currentLegacyDateTimeZone, currentTimeZone } from '@/utils/date';
import { currentLogging } from '@/utils/logging';
import { useSelectionStore } from '@/stores/selection.store';
import { useUiInteractionStore } from '@/stores/uiInteraction.store';

export const taskKeys = {
  all: ['tasks'] as const,
  list: (params?: TaskQuery) => ['tasks', params ?? {}] as const,
  detail: (id: string) => ['task', id] as const,
};

// Engine 模式的查询依赖（local-first-v3 issue 06）：任务行嵌入标签芯片，
// 详情另含子任务；tagId 按有效 Tag 匹配，还依赖 Project / Area 的 Tag（ADR 2026-10-01-effective-tags）；
// Anytime / Someday / Logbook 的任务可见性依赖所属 Project 状态。
export function tasksQueryDefinition(params?: TaskQuery) {
  const needsProject =
    hidesTasksInLaterProjects(params?.view) || hidesTasksInLoggedProjects(params?.view);
  return {
    queryKey: taskKeys.list(params),
    queryFn: () => getTasks(params),
    dependsOn: params?.tagId
      ? (['task', 'tag', 'project', 'area', 'subtask', 'attachment'] as const)
      : needsProject
        ? (['task', 'tag', 'project', 'subtask', 'attachment'] as const)
        : (['task', 'tag', 'subtask', 'attachment'] as const),
  };
}

export function useTasksQuery(params?: TaskQuery, options?: { enabled?: boolean }) {
  return useReplicaQuery({ ...tasksQueryDefinition(params), enabled: options?.enabled });
}

// 键不挂在 taskKeys.all 下：那里的缓存按 TaskResponseDto[] 就地改写。
export const taskSearchKeys = {
  search: (q: string, extended: boolean, tagIds: readonly string[] = []) =>
    ['task-search', q, extended, [...tagIds]] as const,
};

const NO_TAG_IDS: readonly string[] = [];

/**
 * 任务搜索（Quick Find）。输入先防抖：本地副本只合并连续击键（50ms），
 * REST 回退 300ms。空白搜索词且没有 Tag 条件时不查询。searchedQuery 为
 * 本次结果对应的搜索词（高亮用，与结果同步）。tagIds 为 `#tag` 条件：
 * 各 Tag 之间 AND，按有效 Tag 的子树命中，所以还依赖 Project / Area。
 */
export function useTaskSearchQuery(
  q: string,
  options?: { extended?: boolean; tagIds?: readonly string[] },
) {
  const engineMode = useLiveQueryMode();
  const searchedQuery = useDebouncedValue(q.trim(), engineMode ? 50 : 300);
  const extended = options?.extended === true;
  const tagIds = options?.tagIds ?? NO_TAG_IDS;
  const result = useReplicaQuery({
    queryKey: taskSearchKeys.search(searchedQuery, extended, tagIds),
    queryFn: () => searchTasks(searchedQuery, { extended, tagIds }),
    dependsOn:
      tagIds.length > 0
        ? ['task', 'subtask', 'tag', 'project', 'area']
        : ['task', 'subtask', 'tag'],
    enabled: searchedQuery.length > 0 || tagIds.length > 0,
  });
  return { ...result, searchedQuery };
}

export function useTaskQuery(id: string, options?: { enabled?: boolean }) {
  const depsEnabled = useFeatureEnabled('taskDependencies');
  return useReplicaQuery({
    queryKey: taskKeys.detail(id),
    queryFn: () => getTask(id),
    // When taskDependencies is enabled, another task's status or blockedByIds can change this
    // task's blockedBy/blocks list; keep row-scoped precision when the optional feature is off.
    // See ADR 2026-12-14-task-dependencies.
    dependsOn: depsEnabled
      ? ['task', 'subtask', 'attachment', 'tag']
      : [{ entity: 'task', ids: [id] }, 'subtask', 'attachment', 'tag'],
    enabled: !!id && (options?.enabled ?? true),
  });
}

// Helper: apply a change to a task in a list array
function applyToTaskInList(
  list: TaskResponseDto[] | undefined,
  taskId: string,
  updater: (task: TaskResponseDto) => TaskResponseDto,
): TaskResponseDto[] | undefined {
  if (!list) return list;
  return list.map((t) => (t.id === taskId ? updater(t) : t));
}

// Helper: remove a task from a list array
function removeTaskFromList(
  list: TaskResponseDto[] | undefined,
  taskId: string,
): TaskResponseDto[] | undefined {
  if (!list) return list;
  return list.filter((t) => t.id !== taskId);
}

// Optimistic updates must cover both list families: ['tasks'] (TaskList
// views) and ['feed'] (Inbox/Today/Anytime/... — most of the app). Patching
// only ['tasks'] leaves feed views showing the old state until the refetch
// lands, e.g. a dropped row snapping back before jumping to its new slot.
const TASK_LIST_ROOTS = ['tasks', 'feed'];

async function cancelTaskLists(queryClient: QueryCacheFacade) {
  await cancelRoots(queryClient, TASK_LIST_ROOTS);
}

function snapshotTaskLists(queryClient: QueryCacheFacade): CacheSnapshot {
  return snapshotRoots(queryClient, TASK_LIST_ROOTS);
}

type ListItem = { id: string; type?: string };

/** Only task rows: feed lists mix tasks and projects that may share nothing but shape. */
function isTaskRow(item: ListItem): boolean {
  return item.type === undefined || item.type === 'task';
}

function patchTaskInLists(
  queryClient: QueryCacheFacade,
  taskId: string,
  updater: (task: TaskResponseDto) => TaskResponseDto,
) {
  queryClient.setQueriesData<TaskResponseDto[]>({ queryKey: taskKeys.all }, (old) =>
    applyToTaskInList(old, taskId, updater),
  );
  queryClient.setQueriesData<FeedItem[]>({ queryKey: ['feed'] }, (old) =>
    old?.map((item) =>
      item.type === 'task' && item.id === taskId
        ? ({ ...updater(item as unknown as TaskResponseDto), type: 'task' } as FeedItem)
        : item,
    ),
  );
}

/**
 * 了结 / 恢复任务时一并乐观修补所属项目的进度计数（完成 + 取消 / 非 Trash
 * 总数，ADR 2026-09-19-task-terminal-state-settled-at）：进度饼在勾选当下就开始过渡，不等写后重查。
 */
const TASK_STATUS_ROOTS = [...TASK_LIST_ROOTS, 'projects', 'project'];

function isSettledStatus(status: unknown): boolean {
  return status === TaskStatus.COMPLETED || status === TaskStatus.CANCELLED;
}

type CountedTask = Pick<TaskResponseDto, 'projectId' | 'status' | 'trashedAt'>;

function findCachedTask(queryClient: QueryCacheFacade, taskId: string): CountedTask | undefined {
  const detail = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
  if (detail) return detail;
  for (const root of TASK_LIST_ROOTS) {
    for (const [, list] of queryClient.getQueriesData<(ListItem & Partial<CountedTask>)[]>({
      queryKey: [root],
    })) {
      const found = list?.find((item) => isTaskRow(item) && item.id === taskId);
      if (found && found.projectId !== undefined) return found as CountedTask;
    }
  }
  return undefined;
}

function bumpProjectProgress(queryClient: QueryCacheFacade, projectId: string, delta: number) {
  const bump = <T extends { taskTotalCount: number; taskCompletedCount: number }>(
    project: T,
  ): T => ({
    ...project,
    taskCompletedCount: Math.min(
      project.taskTotalCount,
      Math.max(0, project.taskCompletedCount + delta),
    ),
  });
  queryClient.setQueriesData<ProjectResponseDto[]>({ queryKey: ['projects'] }, (old) =>
    old?.map((project) => (project.id === projectId ? bump(project) : project)),
  );
  queryClient.setQueryData<ProjectResponseDto>(['project', projectId], (old) =>
    old ? bump(old) : old,
  );
  queryClient.setQueriesData<FeedItem[]>({ queryKey: ['feed'] }, (old) =>
    old?.map((item) => (item.type === 'project' && item.id === projectId ? bump(item) : item)),
  );
}

/** 按缓存里的旧状态求所属项目与计数增量；不计入进度（无项目 / 在 Trash）时为 null。 */
function progressDelta(queryClient: QueryCacheFacade, taskId: string, nextStatus: TaskStatus) {
  const task = findCachedTask(queryClient, taskId);
  if (!task?.projectId || task.trashedAt) return null;
  const delta = Number(isSettledStatus(nextStatus)) - Number(isSettledStatus(task.status));
  return delta === 0 ? null : { projectId: task.projectId, delta };
}

/**
 * 完成预览：任务行勾上后先停留再提交（useCompletionRhythm），停留期间已把
 * 这一项计入项目进度，提交时由 useCompleteTask 接管，不再重复计数。
 * 键为任务 id，值为计入的项目 id。
 */
const settlePreviews = new Map<string, string>();

/** 须在改写任务状态之前调用；返回是否接管了完成预览（失败回滚时要一并撤回）。 */
function patchProjectProgress(
  queryClient: QueryCacheFacade,
  taskId: string,
  nextStatus: TaskStatus,
): boolean {
  const previewedProject = settlePreviews.get(taskId);
  settlePreviews.delete(taskId);
  const change = progressDelta(queryClient, taskId, nextStatus);
  if (previewedProject !== undefined && isSettledStatus(nextStatus)) {
    // 预览已计入；预览后任务若换了项目，按新项目补齐
    if (change && change.projectId !== previewedProject) {
      bumpProjectProgress(queryClient, previewedProject, -1);
      bumpProjectProgress(queryClient, change.projectId, change.delta);
    }
    return true;
  }
  if (previewedProject !== undefined) bumpProjectProgress(queryClient, previewedProject, -1);
  if (change) bumpProjectProgress(queryClient, change.projectId, change.delta);
  return false;
}

/**
 * 任务完成预览（useCompletionRhythm 的停留阶段）：show 立即把任务计入所属
 * 项目进度，clear 撤回（撤销勾选，或提交后未被 useCompleteTask 接管时兜底）。
 * 均幂等。
 */
export function useTaskSettlePreview() {
  const queryClient = useQueryCache();
  return useMemo(
    () => ({
      show(taskId: string) {
        if (settlePreviews.has(taskId)) return;
        const change = progressDelta(queryClient, taskId, TaskStatus.COMPLETED);
        if (!change) return;
        settlePreviews.set(taskId, change.projectId);
        bumpProjectProgress(queryClient, change.projectId, change.delta);
      },
      clear(taskId: string) {
        const projectId = settlePreviews.get(taskId);
        if (projectId === undefined) return;
        settlePreviews.delete(taskId);
        bumpProjectProgress(queryClient, projectId, -1);
      },
    }),
    [queryClient],
  );
}

function removeTaskFromLists(queryClient: QueryCacheFacade, taskId: string) {
  queryClient.setQueriesData<TaskResponseDto[]>({ queryKey: taskKeys.all }, (old) =>
    removeTaskFromList(old, taskId),
  );
  queryClient.setQueriesData<FeedItem[]>({ queryKey: ['feed'] }, (old) =>
    old?.filter((item) => !(item.type === 'task' && item.id === taskId)),
  );
}

/**
 * Reorder the task rows of a list in place: the slots currently held by
 * reordered tasks are refilled in the new order; every other row (projects
 * in feeds, tasks outside the dragged set) keeps its slot. Works for any
 * list shape, so partial views and mixed feeds get the new order at once.
 */
export function reorderInSlots<T extends ListItem>(list: T[], orderedIds: string[]): T[] {
  const rank = new Map(orderedIds.map((id, index) => [id, index]));
  const slots: number[] = [];
  list.forEach((item, index) => {
    if (isTaskRow(item) && rank.has(item.id)) slots.push(index);
  });
  if (slots.length < 2) return list;
  const members = slots
    .map((index) => list[index])
    .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const next = [...list];
  slots.forEach((slot, index) => {
    next[slot] = members[index];
  });
  return next;
}

/**
 * feed 混排的槽位重排：按 items（任务与项目行）的目标顺序重排列表中的
 * 成员行，非成员行原位不动。任务行（tasks 列表无 type）按 task 计。
 */
export function reorderFeedInSlots<T extends ListItem>(list: T[], items: FeedOrderItem[]): T[] {
  const keyOf = (item: ListItem) => `${item.type ?? 'task'}:${item.id}`;
  const rank = new Map(items.map((item, index) => [`${item.type}:${item.id}`, index]));
  const slots: number[] = [];
  list.forEach((item, index) => {
    if (rank.has(keyOf(item))) slots.push(index);
  });
  if (slots.length < 2) return list;
  const members = slots
    .map((index) => list[index])
    .sort((a, b) => (rank.get(keyOf(a)) ?? 0) - (rank.get(keyOf(b)) ?? 0));
  const next = [...list];
  slots.forEach((slot, index) => {
    next[slot] = members[index];
  });
  return next;
}

/** 客户端侧创建参数：afterTaskId 仅作本地乐观插入与 Engine 一步定位，不进 REST 请求体。 */
export type CreateTaskVariables = CreateTaskDto & {
  afterTaskId?: string;
};

function insertTaskInList<T extends { id: string }>(
  list: T[] | undefined,
  item: T,
  afterTaskId?: string,
): T[] | undefined {
  if (!list) return list;
  const deduped = list.filter((row) => row.id !== item.id);
  if (afterTaskId) {
    const idx = deduped.findIndex((row) => row.id === afterTaskId);
    if (idx >= 0) {
      return [...deduped.slice(0, idx + 1), item, ...deduped.slice(idx + 1)];
    }
  }
  return [...deduped, item];
}

function replaceTaskInList<T extends { id: string }>(
  list: T[] | undefined,
  tempId: string | undefined,
  real: T,
  afterTaskId?: string,
): T[] | undefined {
  if (!list) return list;
  const realIdx = list.findIndex((row) => row.id === real.id);
  const tempIdx = tempId ? list.findIndex((row) => row.id === tempId) : -1;
  if (realIdx >= 0) {
    return list
      .filter((row) => row.id !== tempId || row.id === real.id)
      .map((row) => (row.id === real.id ? real : row));
  }
  if (tempIdx >= 0) {
    return list.map((row, idx) => (idx === tempIdx ? real : row));
  }
  return insertTaskInList(list, real, afterTaskId);
}

function currentViewContext(): ViewContext {
  return {
    timeZone: currentTimeZone(),
    legacyDateTimeZone: currentLegacyDateTimeZone(),
    now: new Date(),
    logging: currentLogging(),
  };
}

function isFeedListKey(key: readonly unknown[]): key is ['feed', FeedView] {
  return key.length === 2 && key[0] === 'feed' && typeof key[1] === 'string';
}

export function useCreateTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (variables: CreateTaskVariables) => {
      const { afterTaskId, ...data } = variables;
      return createTask(data, afterTaskId ? { afterTaskId } : undefined);
    },
    onMutate: async (variables) => {
      const { afterTaskId, ...data } = variables;
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      const now = new Date().toISOString();
      const tempId = data.id ?? crypto.randomUUID();
      const cachedTags = queryClient.getQueryData<TagResponseDto[]>(['tags']) ?? [];
      const tags = (data.tagIds ?? [])
        .map((id) => cachedTags.find((tag) => tag.id === id))
        .filter((tag): tag is TagResponseDto => tag !== undefined);
      const start = resolveTaskStart(data.start, data.scheduledDate, data.projectId, data.areaId);
      const scheduledDate = data.start === Start.SOMEDAY ? null : (data.scheduledDate ?? null);
      const tempTask: TaskResponseDto = {
        id: tempId,
        title: data.title,
        notes: data.notes ?? null,
        scheduledDate,
        start,
        reminderTime: data.reminderTime ?? null,
        repeatRule: data.repeatRule ?? null,
        repeatSourceId: null,
        dueDate: data.dueDate ?? null,
        status: TaskStatus.ACTIVE,
        completedAt: null,
        trashedAt: null,
        projectId: data.projectId ?? null,
        headingId: data.projectId ? (data.headingId ?? null) : null,
        areaId: data.areaId ?? null,
        tags,
        subtasks: [],
        subtaskCount: 0,
        attachmentCount: 0,
        ...(data.graphPosition !== undefined
          ? { graphPosition: normalizeTaskGraphPosition(data.graphPosition) }
          : {}),
        createdAt: now,
        updatedAt: now,
      };
      // Optimistically insert into both ['tasks'] and matching ['feed', view] so shortcuts
      // expand the new row on the same frame without waiting for persistence.
      // See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
      queryClient.setQueriesData<TaskResponseDto[]>({ queryKey: taskKeys.all }, (old) =>
        insertTaskInList(old, tempTask, afterTaskId),
      );
      const viewContext = currentViewContext();
      const matchFields = {
        status: tempTask.status,
        start: tempTask.start,
        scheduledDate: tempTask.scheduledDate,
        dueDate: tempTask.dueDate,
        trashedAt: tempTask.trashedAt,
        repeatRule: tempTask.repeatRule,
        settledAt: null,
        projectId: tempTask.projectId,
        areaId: tempTask.areaId,
      };
      const feedItem: TaskFeedItem = { ...tempTask, type: 'task', tags };
      const matchedFeedKeys: Array<['feed', FeedView]> = [];
      for (const [key, old] of queryClient.getQueriesData<FeedItem[]>({ queryKey: ['feed'] })) {
        if (!Array.isArray(old) || !isFeedListKey(key)) continue;
        if (!taskMatchesView(matchFields, key[1], viewContext)) continue;
        matchedFeedKeys.push(key);
        queryClient.setQueryData<FeedItem[]>(key, (current) =>
          insertTaskInList(current, feedItem, afterTaskId),
        );
      }
      return { snapshot, tempId, afterTaskId, matchedFeedKeys };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.tempId) {
        const ui = useUiInteractionStore.getState();
        if (ui.expandedId === ctx.tempId) ui.setExpandedId(null);
        const sel = useSelectionStore.getState();
        if (sel.selectedIds.includes(ctx.tempId)) {
          sel.setSelection(sel.selectedIds.filter((id) => id !== ctx.tempId));
        }
      }
    },
    onSuccess: (task, _data, ctx) => {
      // 原位替换 temp 项并幂等去重：保留 afterTaskId 插入槽位，不跳到列表末尾。
      const tempId = ctx?.tempId;
      queryClient.setQueriesData<TaskResponseDto[]>({ queryKey: taskKeys.all }, (old) =>
        replaceTaskInList(old, tempId, task, ctx?.afterTaskId),
      );
      const feedItem: TaskFeedItem = { ...task, type: 'task', tags: task.tags ?? [] };
      for (const key of ctx?.matchedFeedKeys ?? []) {
        queryClient.setQueryData<FeedItem[]>(key, (old) =>
          replaceTaskInList(old, tempId, feedItem, ctx?.afterTaskId),
        );
      }
      // 兼容忽略客户端预生成 id 的后端/测试桩：若返回不同 id，无缝迁移展开与选中。
      if (tempId && task.id !== tempId) {
        const ui = useUiInteractionStore.getState();
        if (ui.expandedId === tempId) ui.setExpandedId(task.id);
        const sel = useSelectionStore.getState();
        if (sel.selectedIds.includes(tempId)) {
          sel.setSelection(sel.selectedIds.map((id) => (id === tempId ? task.id : id)));
        }
      }
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateTaskDto }) => updateTask(id, data),
    onMutate: async ({ id, data }) => {
      // 编辑新到条目即已读（New in Today）。
      markNewInTodaySeen('task', id);
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      const now = new Date().toISOString();
      // Trash 中改日期 / 归属 / 标签等即放回（同 planTaskUpdate）
      const putBack = taskUpdatePutsBack(data) ? { trashedAt: null } : {};
      const syncBlockedBy = (task: TaskResponseDto) =>
        data.blockedByIds !== undefined && task.blockedBy
          ? { blockedBy: task.blockedBy.filter((ref) => data.blockedByIds!.includes(ref.id)) }
          : {};
      patchTaskInLists(queryClient, id, (task) => ({
        ...task,
        ...data,
        ...syncBlockedBy(task),
        ...putBack,
        updatedAt: now,
      }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, ...data, ...syncBlockedBy(old), ...putBack, updatedAt: now } : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _error, { id }) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => deleteTask(id),
    onMutate: async (id) => {
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      removeTaskFromLists(queryClient, id);
      return { snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => completeTask(id),
    onMutate: async (id) => {
      await cancelRoots(queryClient, TASK_STATUS_ROOTS);
      const snapshot = snapshotRoots(queryClient, TASK_STATUS_ROOTS);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      const previewed = patchProjectProgress(queryClient, id, TaskStatus.COMPLETED);
      const now = new Date().toISOString();
      patchTaskInLists(queryClient, id, (task) => ({
        ...task,
        status: TaskStatus.COMPLETED,
        completedAt: now,
      }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, status: TaskStatus.COMPLETED, completedAt: now } : old,
      );
      return { snapshot, detailSnapshot, id, previewed };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
      // 快照里已含停留阶段预览计入的进度，须另行撤回
      const projectId = ctx?.previewed ? findCachedTask(queryClient, ctx.id)?.projectId : null;
      if (projectId) bumpProjectProgress(queryClient, projectId, -1);
    },
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
    },
  });
}

export function useUncompleteTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => uncompleteTask(id),
    onMutate: async (id) => {
      await cancelRoots(queryClient, TASK_STATUS_ROOTS);
      const snapshot = snapshotRoots(queryClient, TASK_STATUS_ROOTS);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      patchProjectProgress(queryClient, id, TaskStatus.ACTIVE);
      patchTaskInLists(queryClient, id, (task) => ({
        ...task,
        status: TaskStatus.ACTIVE,
        completedAt: null,
      }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, status: TaskStatus.ACTIVE, completedAt: null } : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
    },
  });
}

export function useCancelTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => cancelTask(id),
    onMutate: async (id) => {
      await cancelRoots(queryClient, TASK_STATUS_ROOTS);
      const snapshot = snapshotRoots(queryClient, TASK_STATUS_ROOTS);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      patchProjectProgress(queryClient, id, TaskStatus.CANCELLED);
      const now = new Date().toISOString();
      patchTaskInLists(queryClient, id, (task) => ({
        ...task,
        status: TaskStatus.CANCELLED,
        completedAt: now,
      }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, status: TaskStatus.CANCELLED, completedAt: now } : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
    },
  });
}

export function useUncancelTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => uncancelTask(id),
    onMutate: async (id) => {
      await cancelRoots(queryClient, TASK_STATUS_ROOTS);
      const snapshot = snapshotRoots(queryClient, TASK_STATUS_ROOTS);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      patchProjectProgress(queryClient, id, TaskStatus.ACTIVE);
      patchTaskInLists(queryClient, id, (task) => ({
        ...task,
        status: TaskStatus.ACTIVE,
        completedAt: null,
      }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, status: TaskStatus.ACTIVE, completedAt: null } : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
    },
  });
}

/**
 * 跳过本次（recurring-tasks-v2）：计划日期推进、Subtask 重置由数据层完成，
 * 不做乐观更新——目标日期依赖规则与账号时区，等写入结果刷新即可。
 */
export function useSkipTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => skipTask(id),
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
    },
  });
}

/**
 * 提前生成下一份（recurring-tasks-v4）：下一份由数据层派生，不做乐观更新；
 * 不可生成时报 RepeatSkipBlockedError。
 */
export function useCreateNextCopy() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => createNextCopy(id),
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
    },
  });
}

export function useReorderTasks() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (orderedIds: string[]) => reorderTasks(orderedIds),
    onMutate: async (orderedIds) => {
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      // 乐观重排 tasks 与 feed 两类列表（槽位保持：非成员行不动），松手
      // 即是新顺序，不再先弹回旧顺序等重查。
      for (const root of TASK_LIST_ROOTS) {
        queryClient.setQueriesData<ListItem[]>({ queryKey: [root] }, (old) =>
          old ? reorderInSlots(old, orderedIds) : old,
        );
      }
      return { snapshot };
    },
    onError: (_err, _ids, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
    },
  });
}

/**
 * feed 拖拽重排（feed-project-ordering spec）：任务与项目行一起按显示顺序
 * 写回——任务写 position，项目写 feedPosition（不动侧边栏顺序）。
 */
export function useReorderFeed() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (items: FeedOrderItem[]) => reorderFeed(items),
    onMutate: async (items) => {
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      for (const root of TASK_LIST_ROOTS) {
        queryClient.setQueriesData<ListItem[]>({ queryKey: [root] }, (old) =>
          old ? reorderFeedInSlots(old, items) : old,
        );
      }
      return { snapshot };
    },
    onError: (_err, _items, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
    },
  });
}

export function useRestoreTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => restoreTask(id),
    onMutate: async (id) => {
      await cancelTaskLists(queryClient);
      const snapshot = snapshotTaskLists(queryClient);
      const detailSnapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(id));
      // 放回只清 trashedAt，了结状态保留（spec: trash-things3）。
      patchTaskInLists(queryClient, id, (task) => ({ ...task, trashedAt: null }));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(id), (old) =>
        old ? { ...old, trashedAt: null } : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) {
        restoreSnapshot(queryClient, ctx.snapshot);
      }
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _error, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
    },
  });
}

export function useConvertTaskToProject() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => convertTaskToProject(id),
    onSuccess: (_data, id) => {
      refreshAfterWrite(queryClient, { queryKey: taskKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: ['tasks'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
    },
  });
}

/** 复制任务（Duplicate，⌘D）：副本紧跟来源任务，data 为副本。 */
export function useDuplicateTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => duplicateTask(id),
    onSuccess: () => {
      refreshAfterWrite(queryClient, { queryKey: ['tasks'] });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
      refreshAfterWrite(queryClient, { queryKey: ['project'] });
      refreshAfterWrite(queryClient, { queryKey: ['project-headings'] });
      refreshAfterWrite(queryClient, { queryKey: ['review'] });
      refreshAfterWrite(queryClient, { queryKey: ['feed'] });
    },
  });
}

// ---------- Subtask hooks ----------

/**
 * Subtask 写入串行执行（乐观补丁仍即时生效）：连续插入时下一条以上一条的
 * 客户端 id 为 afterId，REST 模式下须等上一条落库后再发。
 */
const SUBTASK_WRITE_SCOPE = { id: 'subtask-write' };
const SUBTASK_WRITE_KEY = ['subtask-write'] as const;

/**
 * REST 模式的写后刷新：队列里还有后续 Subtask 写入时跳过——此时 refetch 会
 * 冲掉后续写入的乐观行（连续插入时正在输入的行会闪没、丢焦），由最后一个统一刷新。
 */
function useRefreshAfterSubtaskWrite() {
  const queryClient = useQueryCache();
  const mutations = useQueryClient();
  return () => {
    // 结算回调执行时自身仍计入 isMutating
    if (mutations.isMutating({ mutationKey: SUBTASK_WRITE_KEY }) > 1) return;
    refreshAfterWrite(queryClient, { queryKey: ['task'] });
    refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
    refreshAfterWrite(queryClient, { queryKey: ['feed'] });
  };
}

// Helper: apply a change to subtasks array within a task detail
function applyToSubtasks(
  task: TaskResponseDto | undefined,
  updater: (subtasks: SubtaskResponseDto[]) => SubtaskResponseDto[],
): TaskResponseDto | undefined {
  if (!task) return task;
  return { ...task, subtasks: updater(task.subtasks ?? []) };
}

function applyToSubtaskInArray(
  subtasks: SubtaskResponseDto[],
  subtaskId: string,
  updater: (subtask: SubtaskResponseDto) => SubtaskResponseDto,
): SubtaskResponseDto[] {
  return subtasks.map((s) => (s.id === subtaskId ? updater(s) : s));
}

export function useCreateSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: ({ taskId, data }: { taskId: string; data: CreateSubtaskDto }) =>
      createSubtask(taskId, data),
    onMutate: async ({ taskId, data }) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      // 带客户端 id 时乐观行即最终行，不必换 id（输入框不重建、不丢焦）
      const tempId = data.id ?? crypto.randomUUID();
      const tempSubtask: SubtaskResponseDto = {
        id: tempId,
        title: data.title,
        status: TaskStatus.ACTIVE,
        completedAt: null,
        taskId,
        createdAt: now,
        updatedAt: now,
      };
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) => {
          const afterIndex = data.afterId ? subtasks.findIndex((s) => s.id === data.afterId) : -1;
          if (afterIndex < 0) return [...subtasks, tempSubtask];
          const next = [...subtasks];
          next.splice(afterIndex + 1, 0, tempSubtask);
          return next;
        }),
      );
      return { snapshot, tempId, taskId };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSuccess: (subtask, _vars, ctx) => {
      // Replace temp subtask with server-returned real value
      const tempId = ctx?.tempId;
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(subtask.taskId), (old) =>
        applyToSubtasks(old, (subtasks) => {
          // 同 useCreateTask：幂等去重，防止并发缓存更新已写入真实行时
          // 重复追加（duplicate key → 卸载重建 → 丢焦）。
          // 原位替换，保留插入位置。
          const at = subtasks.findIndex((s) => s.id === tempId || s.id === subtask.id);
          const deduped = subtasks.filter((s) => s.id !== tempId && s.id !== subtask.id);
          if (at < 0) return [...deduped, subtask];
          deduped.splice(at, 0, subtask);
          return deduped;
        }),
      );
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useUpdateSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: ({ id, data }: { id: string; data: UpdateSubtaskDto }) => updateSubtask(id, data),
    onMutate: async ({ id, data }) => {
      // Find taskId from current detail cache
      const queries = queryClient.getQueriesData<TaskResponseDto>({
        queryKey: taskKeys.all,
      });
      let taskId: string | undefined;
      for (const [, taskData] of queries) {
        if (taskData?.subtasks?.some((s) => s.id === id)) {
          taskId = taskData.id;
          break;
        }
      }
      // If not found in list, search detail caches
      if (!taskId) {
        const detailQueries = queryClient.getQueriesData<TaskResponseDto>({
          queryKey: ['task'],
        });
        for (const [, taskData] of detailQueries) {
          if (taskData?.subtasks?.some((s) => s.id === id)) {
            taskId = taskData.id;
            break;
          }
        }
      }
      if (!taskId) return { taskId: undefined };
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          applyToSubtaskInArray(subtasks, id, (s) => ({
            ...s,
            ...data,
            updatedAt: now,
          })),
        ),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useDeleteSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: ({ id }: { id: string; taskId: string }) => deleteSubtask(id),
    onMutate: async ({ id, taskId }) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) => subtasks.filter((s) => s.id !== id)),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useCompleteSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: (id: string) => completeSubtask(id),
    onMutate: async (id) => {
      // Find taskId from detail caches
      const detailQueries = queryClient.getQueriesData<TaskResponseDto>({
        queryKey: ['task'],
      });
      let taskId: string | undefined;
      for (const [, taskData] of detailQueries) {
        if (taskData?.subtasks?.some((s) => s.id === id)) {
          taskId = taskData.id;
          break;
        }
      }
      if (!taskId) return { taskId: undefined };
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          applyToSubtaskInArray(subtasks, id, (s) => ({
            ...s,
            status: TaskStatus.COMPLETED,
            completedAt: now,
            updatedAt: now,
          })),
        ),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useUncompleteSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: (id: string) => uncompleteSubtask(id),
    onMutate: async (id) => {
      // Find taskId from detail caches
      const detailQueries = queryClient.getQueriesData<TaskResponseDto>({
        queryKey: ['task'],
      });
      let taskId: string | undefined;
      for (const [, taskData] of detailQueries) {
        if (taskData?.subtasks?.some((s) => s.id === id)) {
          taskId = taskData.id;
          break;
        }
      }
      if (!taskId) return { taskId: undefined };
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          applyToSubtaskInArray(subtasks, id, (s) => ({
            ...s,
            status: TaskStatus.ACTIVE,
            completedAt: null,
            updatedAt: now,
          })),
        ),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useCancelSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: (id: string) => cancelSubtask(id),
    onMutate: async (id) => {
      // Find taskId from detail caches
      const detailQueries = queryClient.getQueriesData<TaskResponseDto>({
        queryKey: ['task'],
      });
      let taskId: string | undefined;
      for (const [, taskData] of detailQueries) {
        if (taskData?.subtasks?.some((s) => s.id === id)) {
          taskId = taskData.id;
          break;
        }
      }
      if (!taskId) return { taskId: undefined };
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          applyToSubtaskInArray(subtasks, id, (s) => ({
            ...s,
            status: TaskStatus.CANCELLED,
            completedAt: now,
            updatedAt: now,
          })),
        ),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useUncancelSubtask() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: (id: string) => uncancelSubtask(id),
    onMutate: async (id) => {
      // Find taskId from detail caches
      const detailQueries = queryClient.getQueriesData<TaskResponseDto>({
        queryKey: ['task'],
      });
      let taskId: string | undefined;
      for (const [, taskData] of detailQueries) {
        if (taskData?.subtasks?.some((s) => s.id === id)) {
          taskId = taskData.id;
          break;
        }
      }
      if (!taskId) return { taskId: undefined };
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const now = new Date().toISOString();
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          applyToSubtaskInArray(subtasks, id, (s) => ({
            ...s,
            status: TaskStatus.ACTIVE,
            completedAt: null,
            updatedAt: now,
          })),
        ),
      );
      return { taskId, snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.taskId && ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(ctx.taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

export function useReorderSubtasks() {
  const queryClient = useQueryCache();
  const refreshSubtaskWrites = useRefreshAfterSubtaskWrite();
  return useMutation({
    mutationKey: SUBTASK_WRITE_KEY,
    scope: SUBTASK_WRITE_SCOPE,
    mutationFn: ({ taskId, orderedIds }: { taskId: string; orderedIds: string[] }) =>
      reorderSubtasks(taskId, orderedIds),
    onMutate: async ({ taskId, orderedIds }) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.detail(taskId) });
      const snapshot = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail(taskId));
      const rank = new Map(orderedIds.map((id, index) => [id, index]));
      queryClient.setQueryData<TaskResponseDto>(taskKeys.detail(taskId), (old) =>
        applyToSubtasks(old, (subtasks) =>
          [...subtasks].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)),
        ),
      );
      return { snapshot };
    },
    onError: (_err, { taskId }, ctx) => {
      if (ctx?.snapshot !== undefined) {
        queryClient.setQueryData(taskKeys.detail(taskId), ctx.snapshot);
      }
    },
    onSettled: () => refreshSubtaskWrites(),
  });
}

/**
 * 按当前给定顺序将多条任务串联为依赖链（[0] → [1] → ... → [n-1]）。
 * 所有写操作发生在同一次用户动作内，天然归入单步 Undo。
 * See ADR 2026-12-14-task-dependencies.
 */
export function useChainTasks() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: async (
      orderedTasks: ReadonlyArray<{ id: string; blockedByIds?: readonly string[] }>,
    ) => {
      if (orderedTasks.length < 2) return 0;
      const allKnown = await getTasks({ completed: true });
      const byId = new Map<string, string[]>(
        allKnown.map((task) => [task.id, task.blockedByIds ?? []]),
      );
      const patches = planSequentialChain(orderedTasks, (id) => byId.get(id));
      for (const patch of patches) {
        await updateTask(patch.id, { blockedByIds: patch.blockedByIds });
      }
      return patches.length;
    },
    onSettled: () => {
      for (const root of [...TASK_LIST_ROOTS, 'task']) {
        refreshAfterWrite(queryClient, { queryKey: [root] });
      }
    },
  });
}

/**
 * 新建一条以来源任务为前置的后续任务，继承来源任务的项目 / 分组 / 区域归属。
 * See ADR 2026-12-14-task-dependencies.
 */
export function useCreateSuccessorTask() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: async ({
      source,
      title,
      graphPosition,
    }: {
      source: Pick<TaskResponseDto, 'id' | 'projectId' | 'headingId' | 'areaId'>;
      title: string;
      graphPosition?: TaskGraphPosition | null;
    }) => {
      return createTask({
        title,
        projectId: source.projectId ?? undefined,
        headingId: source.projectId ? (source.headingId ?? undefined) : undefined,
        areaId: source.projectId ? undefined : (source.areaId ?? undefined),
        start: Start.ANYTIME,
        blockedByIds: [source.id],
        ...(graphPosition !== undefined ? { graphPosition } : {}),
      });
    },
    onSettled: () => {
      for (const root of [...TASK_LIST_ROOTS, 'task', 'projects', 'project']) {
        refreshAfterWrite(queryClient, { queryKey: [root] });
      }
    },
  });
}

/**
 * 批量更新多个任务的依赖图画布坐标（一键自动整理 / 批量拖拽）。
 * Engine 模式下经 `engine.updateMany` 单事务单次通知写入，自动归入单步 Undo 且不产生中间回弹态。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function useUpdateTaskGraphPositions() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: async (
      patches: ReadonlyArray<{ id: string; graphPosition: TaskGraphPosition | null }>,
    ) => {
      const normalized = patches.map((patch) => ({
        id: patch.id,
        graphPosition: normalizeTaskGraphPosition(patch.graphPosition),
      }));
      if (normalized.length === 0) return 0;
      await updateTaskGraphPositions(normalized);
      return normalized.length;
    },
    onMutate: async (patches) => {
      if (patches.length === 0) return { snapshots: [] as Array<[readonly unknown[], unknown]> };
      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      const byId = new Map(
        patches.map((patch) => [patch.id, normalizeTaskGraphPosition(patch.graphPosition)]),
      );
      const snapshots: Array<[readonly unknown[], unknown]> = [];
      for (const [key, data] of queryClient.getQueriesData<TaskResponseDto[]>({
        queryKey: ['tasks'],
      })) {
        if (!Array.isArray(data)) continue;
        if (!data.some((task) => byId.has(task.id))) continue;
        snapshots.push([key, data]);
        queryClient.setQueryData<TaskResponseDto[]>(
          key,
          data.map((task) =>
            byId.has(task.id) ? { ...task, graphPosition: byId.get(task.id) ?? null } : task,
          ),
        );
      }
      return { snapshots };
    },
    onError: (_err, _patches, ctx) => {
      for (const [key, data] of ctx?.snapshots ?? []) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => {
      for (const root of [...TASK_LIST_ROOTS, 'task']) {
        refreshAfterWrite(queryClient, { queryKey: [root] });
      }
    },
  });
}
