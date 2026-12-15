import { useMutation } from '@tanstack/react-query';
import { mergeSlotOrder } from '@taskora/engine';

import type { QueryCacheFacade } from '../engine/live-queries';
import type {
  CreateProjectHeadingDto,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  ReorderProjectHeadingLayoutDto,
  TaskResponseDto,
  UpdateProjectHeadingDto,
} from '@taskora/shared';

import type { HeadingOwnerInput } from '@/api/project-heading-backend';
import {
  archiveProjectHeading,
  convertProjectHeadingToProject,
  createProjectHeading,
  deleteProjectHeading,
  getActiveHeadings,
  getProjectHeadings,
  moveProjectHeading,
  reorderProjectHeadingLayout,
  unarchiveProjectHeading,
  updateProjectHeading,
} from '@/api/project-headings.api';
import { taskKeys } from './useTasks';
import { refreshAfterWrite, useQueryCache } from './cache-patches';
import { useReplicaQuery } from './useEngineQuery';

type HeadingOwnerScope = { projectId: string } | { areaId: string };

function normalizeOwner(owner: HeadingOwnerInput): HeadingOwnerScope | null {
  if (typeof owner === 'string') return owner ? { projectId: owner } : null;
  if (owner.projectId) return { projectId: owner.projectId };
  if (owner.areaId) return { areaId: owner.areaId };
  return null;
}

export const projectHeadingKeys = {
  all: ['project-headings'] as const,
  list: (owner: HeadingOwnerInput, includeArchived?: boolean) => {
    const scope = normalizeOwner(owner);
    if (scope && 'areaId' in scope) {
      return ['project-headings', { areaId: scope.areaId, includeArchived: includeArchived ?? false }] as const;
    }
    const projectId = scope && 'projectId' in scope ? scope.projectId : '';
    return ['project-headings', { projectId, includeArchived: includeArchived ?? false }] as const;
  },
  active: ['project-headings', 'active'] as const,
};

export function projectHeadingsQueryDefinition(
  owner: HeadingOwnerInput,
  includeArchived?: boolean,
) {
  const scope = normalizeOwner(owner);
  const dep =
    scope && 'areaId' in scope
      ? ({ entity: 'area', ids: [scope.areaId] } as const)
      : ({ entity: 'project', ids: [scope && 'projectId' in scope ? scope.projectId : ''] } as const);
  return {
    queryKey: projectHeadingKeys.list(owner, includeArchived),
    queryFn: () => getProjectHeadings(owner, { includeArchived }),
    // 项目 / 区域不存在时查询报错：父行也是依赖
    dependsOn: ['project-heading', dep] as const,
  };
}

export function useProjectHeadingsQuery(
  projectId?: string,
  options?: { includeArchived?: boolean },
) {
  return useReplicaQuery({
    ...projectHeadingsQueryDefinition(projectId ?? '', options?.includeArchived),
    enabled: !!projectId,
  });
}

export function useAreaHeadingsQuery(areaId?: string, options?: { includeArchived?: boolean }) {
  return useReplicaQuery({
    ...projectHeadingsQueryDefinition({ areaId: areaId ?? '' }, options?.includeArchived),
    enabled: !!areaId,
  });
}

export function useOwnerHeadingsQuery(
  owner: { projectId?: string; areaId?: string },
  options?: { includeArchived?: boolean },
) {
  const enabled = !!(owner.projectId || owner.areaId);
  return useReplicaQuery({
    ...projectHeadingsQueryDefinition(owner, options?.includeArchived),
    enabled,
  });
}

/** 所有项目与区域中未归档的 Heading（Quick Find 的导航目标）。 */
export function useActiveHeadingsQuery(options?: { enabled?: boolean }) {
  return useReplicaQuery({
    queryKey: projectHeadingKeys.active,
    queryFn: getActiveHeadings,
    dependsOn: ['project-heading'],
    enabled: options?.enabled,
  });
}

function ownerQueryFilter(owner: HeadingOwnerInput) {
  const scope = normalizeOwner(owner);
  if (!scope) return ['project-headings'] as const;
  return ['project-headings', scope] as const;
}

/** 写入成功后的刷新：Engine 模式下由 Engine 变更通知负责（见 refreshAfterWrite）。 */
function refreshHeadingOwnerData(queryClient: QueryCacheFacade, owner: HeadingOwnerInput) {
  refreshAfterWrite(queryClient, { queryKey: ownerQueryFilter(owner) });
  refreshAfterWrite(queryClient, { queryKey: projectHeadingKeys.active });
  refreshAfterWrite(queryClient, { queryKey: taskKeys.all });
  refreshAfterWrite(queryClient, { queryKey: ['projects'] });
  refreshAfterWrite(queryClient, { queryKey: ['feed'] });
}

/** 失败恢复：无论哪种模式都重新读取（重排的乐观补丁没有快照可恢复）。 */
function invalidateHeadingOwnerData(queryClient: QueryCacheFacade, owner: HeadingOwnerInput) {
  void queryClient.invalidateQueries({
    queryKey: ownerQueryFilter(owner),
  });
  void queryClient.invalidateQueries({ queryKey: projectHeadingKeys.active });
  void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  void queryClient.invalidateQueries({ queryKey: ['projects'] });
  void queryClient.invalidateQueries({ queryKey: ['feed'] });
}

export function useCreateProjectHeading() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (data: CreateProjectHeadingDto) => createProjectHeading(data),
    onSuccess: (heading) => {
      refreshHeadingOwnerData(queryClient, {
        projectId: heading.projectId,
        areaId: heading.areaId,
      });
    },
  });
}

export function useUpdateProjectHeading(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateProjectHeadingDto }) =>
      updateProjectHeading(id, data),
    onSuccess: () => {
      refreshHeadingOwnerData(queryClient, owner);
    },
  });
}

export function useDeleteProjectHeading(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => deleteProjectHeading(id),
    onSuccess: () => {
      refreshHeadingOwnerData(queryClient, owner);
    },
  });
}

export function useConvertProjectHeadingToProject(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => convertProjectHeadingToProject(id),
    onSuccess: () => {
      // Heading list + tasks + feed for the source container, and the sidebar
      // project list so the newly created project appears.
      refreshHeadingOwnerData(queryClient, owner);
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
    },
  });
}

export function useMoveProjectHeading(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: ({
      id,
      targetProjectId,
      targetAreaId,
    }: {
      id: string;
      targetProjectId?: string;
      targetAreaId?: string;
    }) =>
      moveProjectHeading(
        id,
        targetProjectId ? { projectId: targetProjectId } : { areaId: targetAreaId },
      ),
    onSuccess: (heading) => {
      // 源容器与目标容器的分组、任务，以及侧边栏项目的任务计数
      refreshHeadingOwnerData(queryClient, owner);
      refreshHeadingOwnerData(queryClient, {
        projectId: heading.projectId,
        areaId: heading.areaId,
      });
      refreshAfterWrite(queryClient, { queryKey: ['projects'] });
    },
  });
}

export function useArchiveProjectHeading(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => archiveProjectHeading(id),
    onSuccess: () => {
      refreshHeadingOwnerData(queryClient, owner);
    },
  });
}

export function useUnarchiveProjectHeading(owner: HeadingOwnerInput) {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (id: string) => unarchiveProjectHeading(id),
    onSuccess: () => {
      refreshHeadingOwnerData(queryClient, owner);
    },
  });
}

export function useReorderProjectHeadingLayout() {
  const queryClient = useQueryCache();
  return useMutation({
    mutationFn: (data: ReorderProjectHeadingLayoutDto) => reorderProjectHeadingLayout(data),
    onMutate: async (layout) => {
      const owner: HeadingOwnerInput = layout.projectId
        ? { projectId: layout.projectId }
        : { areaId: layout.areaId };
      const hasProjects =
        layout.ungroupedProjectIds !== undefined ||
        layout.groups.some((group) => group.projectIds !== undefined);
      await Promise.all([
        queryClient.cancelQueries({
          queryKey: projectHeadingKeys.list(owner),
        }),
        queryClient.cancelQueries({ queryKey: taskKeys.all }),
        ...(hasProjects ? [queryClient.cancelQueries({ queryKey: ['projects'] })] : []),
      ]);

      const headingOrder = new Map(layout.groups.map((group, index) => [group.headingId, index]));
      queryClient.setQueryData<ProjectHeadingResponseDto[]>(
        projectHeadingKeys.list(owner),
        (old) =>
          old
            ? [...old].sort(
                (a, b) =>
                  (headingOrder.get(a.id) ?? Infinity) - (headingOrder.get(b.id) ?? Infinity),
              )
            : old,
      );

      const taskLayout = new Map<
        string,
        {
          headingId: string | null;
          index: number;
        }
      >();
      layout.ungroupedTaskIds.forEach((id, index) => {
        taskLayout.set(id, { headingId: null, index });
      });
      layout.groups.forEach((group) => {
        group.taskIds.forEach((id, index) => {
          taskLayout.set(id, { headingId: group.headingId, index });
        });
      });
      queryClient.setQueriesData<TaskResponseDto[]>({ queryKey: taskKeys.all }, (old) => {
        if (!old) return old;
        const updated = old.map((task) => {
          const next = taskLayout.get(task.id);
          return next ? { ...task, headingId: next.headingId } : task;
        });
        const containerOrder = new Map<string | null, number>([
          [null, -1],
          ...layout.groups.map(
            (group, index) => [group.headingId, index] as [string | null, number],
          ),
        ]);
        return updated.sort((a, b) => {
          const aLayout = taskLayout.get(a.id);
          const bLayout = taskLayout.get(b.id);
          if (!aLayout || !bLayout) return 0;
          const containerDelta =
            (containerOrder.get(aLayout.headingId) ?? 0) -
            (containerOrder.get(bLayout.headingId) ?? 0);
          return containerDelta || aLayout.index - bLayout.index;
        });
      });

      if (hasProjects) {
        const projectHeading = new Map<string, string | null>();
        const visualProjectIds: string[] = [];
        for (const id of layout.ungroupedProjectIds ?? []) {
          projectHeading.set(id, null);
          visualProjectIds.push(id);
        }
        for (const group of layout.groups) {
          for (const id of group.projectIds ?? []) {
            projectHeading.set(id, group.headingId);
            visualProjectIds.push(id);
          }
        }
        queryClient.setQueriesData<ProjectResponseDto[]>({ queryKey: ['projects'] }, (old) => {
          if (!old) return old;
          const updated = old.map((project) =>
            projectHeading.has(project.id)
              ? { ...project, headingId: projectHeading.get(project.id)! }
              : project,
          );
          const mergedOrder = mergeSlotOrder(
            updated.map((project) => project.id),
            visualProjectIds,
          );
          const orderMap = new Map(mergedOrder.map((id, index) => [id, index]));
          return [...updated].sort(
            (a, b) => (orderMap.get(a.id) ?? Infinity) - (orderMap.get(b.id) ?? Infinity),
          );
        });
      }
    },
    onError: (_error, layout) => {
      invalidateHeadingOwnerData(queryClient, {
        projectId: layout.projectId,
        areaId: layout.areaId,
      });
    },
    onSettled: (_data, _error, layout) => {
      refreshHeadingOwnerData(queryClient, {
        projectId: layout.projectId,
        areaId: layout.areaId,
      });
    },
  });
}
