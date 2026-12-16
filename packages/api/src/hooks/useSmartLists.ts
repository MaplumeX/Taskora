import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  DEFAULT_SMART_LIST_COLOR,
  DEFAULT_SMART_LIST_ICON,
  createSmartListEvalIndex,
  defaultSmartListRules,
  evaluateSmartList,
  evaluateSmartLists,
  instantDateKey,
  normalizeSmartListRules,
  type CreateSmartListDto,
  type SmartListResponseDto,
  type SmartListRuleGroup,
  type UpdateSmartListDto,
} from '@taskora/shared';

import {
  countSmartListDraft,
  createSmartList,
  deleteSmartList,
  getSmartList,
  getSmartListCounts,
  getSmartLists,
  getSmartListTasks,
  previewSmartListDraft,
  reorderSmartLists,
  updateSmartList,
} from '@/api/smart-lists.api';
import type { SmartListDraftPreview } from '@/api/smart-list-backend';
import { isEngineMode } from '@/api/task-backend';
import { currentLegacyDateTimeZone, currentTimeZone } from '@/utils/date';
import { refreshAfterWrite, restoreSnapshot, useQueryCache } from './cache-patches';
import { useAreasQuery } from './useAreas';
import { useReplicaQuery } from './useEngineQuery';
import { useFeatureEnabled } from './useFeatureEnabled';
import { useProjectsQuery } from './useProjects';
import { sortByOrderedIds, useTagsQuery } from './useTags';
import { useTasksQuery } from './useTasks';

export const smartListKeys = {
  all: ['smart-lists'] as const,
  detail: (id: string) => ['smart-list', id] as const,
  tasks: (id: string) => ['smart-list-tasks', id] as const,
  counts: ['smart-list-counts'] as const,
  preview: (rulesKey: string) => ['smart-list-preview', rulesKey] as const,
};

const EVAL_DEPS = [
  'smart-list',
  'task',
  'project',
  'area',
  'tag',
  'subtask',
  'attachment',
] as const;

export function useSmartListsQuery(options?: { enabled?: boolean }) {
  const featureEnabled = useFeatureEnabled('smartLists');
  return useReplicaQuery({
    queryKey: smartListKeys.all,
    queryFn: getSmartLists,
    dependsOn: ['smart-list'],
    enabled: (options?.enabled ?? true) && featureEnabled,
  });
}

export function useSmartListQuery(id: string | undefined, options?: { enabled?: boolean }) {
  const featureEnabled = useFeatureEnabled('smartLists');
  return useReplicaQuery({
    queryKey: smartListKeys.detail(id ?? ''),
    queryFn: () => getSmartList(id!),
    dependsOn: id ? [{ entity: 'smart-list', ids: [id] }] : ['smart-list'],
    enabled: Boolean(id) && (options?.enabled ?? true) && featureEnabled,
  });
}

export function useSmartListTasksQuery(id: string | undefined, options?: { enabled?: boolean }) {
  const featureEnabled = useFeatureEnabled('smartLists');
  const depsEnabled = useFeatureEnabled('taskDependencies');
  return useReplicaQuery({
    queryKey: [...smartListKeys.tasks(id ?? ''), depsEnabled] as const,
    queryFn: () => getSmartListTasks(id!),
    dependsOn: EVAL_DEPS,
    enabled: Boolean(id) && (options?.enabled ?? true) && featureEnabled,
  });
}

/**
 * Single-pass batch counts for sidebar / mobile home Smart Lists.
 * In Engine mode, computes all `showCount: true` lists in one local SQLite snapshot;
 * in REST fallback mode, derives counts from cached queries without N requests.
 */
export function useSmartListCountsQuery(options?: { enabled?: boolean }) {
  const featureEnabled = useFeatureEnabled('smartLists');
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const engineActive = isEngineMode();
  const enabled = (options?.enabled ?? true) && featureEnabled;

  const engineCounts = useReplicaQuery({
    queryKey: [...smartListKeys.counts, depsEnabled] as const,
    queryFn: async () => (await getSmartListCounts()) ?? {},
    dependsOn: EVAL_DEPS,
    enabled: enabled && engineActive,
  });

  // REST fallback: reuse cached queries
  const { data: lists = [] } = useSmartListsQuery({ enabled: enabled && !engineActive });
  const restNeedEval = enabled && !engineActive && lists.some((l) => l.showCount);
  const { data: tasks = [] } = useTasksQuery({}, { enabled: restNeedEval });
  const { data: projects = [] } = useProjectsQuery();
  const { data: areas = [] } = useAreasQuery();
  const { data: tags = [] } = useTagsQuery();

  const restCounts = useMemo(() => {
    if (!restNeedEval) return {};
    const index = createSmartListEvalIndex({
      todayKey: instantDateKey(new Date(), currentTimeZone()),
      legacyTimeZone: currentLegacyDateTimeZone(),
      taskDependenciesEnabled: depsEnabled,
      tasks,
      projects,
      areas,
      tags,
    });
    return evaluateSmartLists(
      lists.filter((l) => l.showCount),
      index,
    );
  }, [restNeedEval, depsEnabled, tasks, projects, areas, tags, lists]);

  return engineActive ? (engineCounts.data ?? {}) : restCounts;
}

const EMPTY_PREVIEW: SmartListDraftPreview = { count: 0, sampleTasks: [] };

/** Live match count + sample tasks for an unsaved rule draft inside SmartListEditorDialog. */
export function useSmartListLivePreview(
  rules: SmartListRuleGroup,
  enabled: boolean,
  sampleLimit = 5,
): SmartListDraftPreview {
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const engineActive = isEngineMode();
  const normalized = useMemo(() => normalizeSmartListRules(rules), [rules]);
  const rulesKey = useMemo(() => JSON.stringify(normalized ?? null), [normalized]);

  const enginePreview = useReplicaQuery({
    queryKey: [...smartListKeys.preview(rulesKey), depsEnabled, sampleLimit] as const,
    queryFn: async (): Promise<SmartListDraftPreview> => {
      if (!normalized) return EMPTY_PREVIEW;
      const preview = await previewSmartListDraft(normalized, sampleLimit);
      if (preview) return preview;
      const count = (await countSmartListDraft(normalized)) ?? 0;
      return { count, sampleTasks: [] };
    },
    dependsOn: ['task', 'project', 'area', 'tag', 'subtask', 'attachment'],
    enabled: enabled && engineActive && normalized !== null,
  });

  const restEnabled = enabled && !engineActive && normalized !== null;
  const { data: tasks = [] } = useTasksQuery({}, { enabled: restEnabled });
  const { data: projects = [] } = useProjectsQuery();
  const { data: areas = [] } = useAreasQuery();
  const { data: tags = [] } = useTagsQuery();

  const restPreview = useMemo<SmartListDraftPreview>(() => {
    if (!restEnabled || !normalized) return EMPTY_PREVIEW;
    const index = createSmartListEvalIndex({
      todayKey: instantDateKey(new Date(), currentTimeZone()),
      legacyTimeZone: currentLegacyDateTimeZone(),
      taskDependenciesEnabled: depsEnabled,
      tasks,
      projects,
      areas,
      tags,
    });
    const matched = evaluateSmartList(normalized, index);
    return {
      count: matched.length,
      sampleTasks: matched.slice(0, sampleLimit).map((item) => ({
        id: item.id,
        title: item.title,
        dueDate: typeof item.dueDate === 'string' ? item.dueDate : null,
        scheduledDate: typeof item.scheduledDate === 'string' ? item.scheduledDate : null,
      })),
    };
  }, [restEnabled, normalized, depsEnabled, tasks, projects, areas, tags, sampleLimit]);

  return engineActive ? (enginePreview.data ?? EMPTY_PREVIEW) : restPreview;
}

/** Live match count for an unsaved rule draft inside SmartListEditorDialog. */
export function useSmartListLivePreviewCount(rules: SmartListRuleGroup, enabled: boolean): number {
  return useSmartListLivePreview(rules, enabled).count;
}

export function useCreateSmartList() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (data: CreateSmartListDto) => createSmartList(data),
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: smartListKeys.all });
      const snapshot = queryClient.getQueriesData<SmartListResponseDto[]>({
        queryKey: smartListKeys.all,
      });
      const now = new Date().toISOString();
      const tempId = crypto.randomUUID();
      const temp: SmartListResponseDto = {
        id: tempId,
        title: data.title.trim(),
        icon: data.icon ?? DEFAULT_SMART_LIST_ICON,
        color: data.color ?? DEFAULT_SMART_LIST_COLOR,
        rules: data.rules ?? defaultSmartListRules(),
        showCount: data.showCount ?? true,
        position: null,
        createdAt: now,
        updatedAt: now,
      };
      queryClient.setQueriesData<SmartListResponseDto[]>(
        { queryKey: smartListKeys.all },
        (old) => (old ? [...old, temp] : old),
      );
      return { snapshot, tempId };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
    },
    onSuccess: (created, _data, ctx) => {
      queryClient.setQueriesData<SmartListResponseDto[]>(
        { queryKey: smartListKeys.all },
        (old) => {
          if (!old) return old;
          const withoutTemp = ctx?.tempId ? old.filter((l) => l.id !== ctx.tempId) : old;
          return [...withoutTemp.filter((l) => l.id !== created.id), created];
        },
      );
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.all });
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.counts });
    },
  });
}

export function useUpdateSmartList() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateSmartListDto }) =>
      updateSmartList(id, data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: smartListKeys.all });
      const snapshot = queryClient.getQueriesData<SmartListResponseDto[]>({
        queryKey: smartListKeys.all,
      });
      const detailSnapshot = queryClient.getQueryData<SmartListResponseDto>(
        smartListKeys.detail(id),
      );
      const now = new Date().toISOString();
      const apply = (item: SmartListResponseDto): SmartListResponseDto => ({
        ...item,
        ...data,
        updatedAt: now,
      });
      queryClient.setQueriesData<SmartListResponseDto[]>(
        { queryKey: smartListKeys.all },
        (old) => old?.map((item) => (item.id === id ? apply(item) : item)),
      );
      queryClient.setQueryData<SmartListResponseDto>(smartListKeys.detail(id), (old) =>
        old ? apply(old) : old,
      );
      return { snapshot, detailSnapshot, id };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
      if (ctx?.detailSnapshot !== undefined) {
        queryClient.setQueryData(smartListKeys.detail(ctx.id), ctx.detailSnapshot);
      }
    },
    onSettled: (_data, _err, { id }) => {
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.all });
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.detail(id) });
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.tasks(id) });
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.counts });
    },
  });
}

export function useDeleteSmartList() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => deleteSmartList(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: smartListKeys.all });
      const snapshot = queryClient.getQueriesData<SmartListResponseDto[]>({
        queryKey: smartListKeys.all,
      });
      queryClient.setQueriesData<SmartListResponseDto[]>(
        { queryKey: smartListKeys.all },
        (old) => old?.filter((item) => item.id !== id),
      );
      return { snapshot };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.all });
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.counts });
    },
  });
}

export function useReorderSmartLists() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (orderedIds: string[]) => reorderSmartLists(orderedIds),
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey: smartListKeys.all });
      const snapshot = queryClient.getQueriesData<SmartListResponseDto[]>({
        queryKey: smartListKeys.all,
      });
      queryClient.setQueriesData<SmartListResponseDto[]>(
        { queryKey: smartListKeys.all },
        (old) => (old ? sortByOrderedIds(old, orderedIds) : old),
      );
      return { snapshot };
    },
    onError: (_err, _ids, ctx) => {
      if (ctx?.snapshot) restoreSnapshot(queryClient, ctx.snapshot);
    },
    onSettled: () => {
      refreshAfterWrite(queryClient, { queryKey: smartListKeys.all });
    },
  });
}
