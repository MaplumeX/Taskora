import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { toast } from 'sonner';

import { HeadingStatus, ProjectStatus, TaskStatus } from '@taskora/shared';
import type {
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  TaskResponseDto,
} from '@taskora/shared';

import { TaskItem } from '@/components/task/TaskItem';
import { ProjectFeedRow } from '@/components/feed/ProjectFeedRow';
import { SettledDateBadge } from '@/components/feed/SettledDateBadge';
import {
  useAreaHeadingsQuery,
  useIsLogged,
  useProjectHeadingsQuery,
  useProjectsQuery,
  useProjectUiPrefsStore,
  useTaskRowSelection,
  useTasksQuery,
  useUiInteractionStore,
  useUncancelTask,
  useUncompleteTask,
} from '@taskora/api';
import { cn } from '@/lib/utils';
import { Collapse } from '@/components/ui/collapse';
import { ProjectHeadingRow } from './ProjectHeadingRow';

interface Props {
  projectId?: string;
  areaId?: string;
  /** 已完成项目默认展开已了结区（从 Logbook 点进项目时直接可见内容，对齐 Things 3）。 */
  defaultExpanded?: boolean;
}

type SettledEntry =
  | { kind: 'project'; project: ProjectResponseDto; at: string }
  | { kind: 'task'; task: TaskResponseDto; at: string }
  | {
      kind: 'heading';
      heading: ProjectHeadingResponseDto;
      projects: ProjectResponseDto[];
      tasks: TaskResponseDto[];
      at: string;
    };

/** ISO 时间串可直接按字典序比较；倒序，最近的在前。 */
function byRecentFirst<T>(at: (item: T) => string) {
  return (a: T, b: T) => at(b).localeCompare(at(a));
}

export function ProjectSettledTasks({ projectId, areaId, defaultExpanded = false }: Props) {
  const { t } = useTranslation('project');
  const ownerId = projectId ?? areaId ?? '';
  const { data: mixedTasks = [], isLoading, isError } = useTasksQuery({
    ...(projectId ? { projectId } : { areaId }),
    completed: true,
  });
  const { data: allProjects = [] } = useProjectsQuery();
  const { data: projectHeadings = [] } = useProjectHeadingsQuery(projectId, {
    includeArchived: true,
  });
  const { data: areaHeadings = [] } = useAreaHeadingsQuery(areaId, {
    includeArchived: true,
  });
  const allHeadings = projectId ? projectHeadings : areaHeadings;
  const expanded = useProjectUiPrefsStore(
    (s) => s.completedPanelExpanded[ownerId] ?? defaultExpanded,
  );
  const setCompletedPanelExpanded = useProjectUiPrefsStore(
    (s) => s.setCompletedPanelExpanded,
  );
  const revealId = useUiInteractionStore((s) => s.revealId);
  const uncompleteTask = useUncompleteTask();
  const uncancelTask = useUncancelTask();
  const { selectedId, expandedId, handleRowClick, handleBlankClick } = useTaskRowSelection();
  const isLogged = useIsLogged();

  // 口径：已了结（完成 + 取消），与 taskCompletedCount 统计一致（ADR 2026-09-19-task-terminal-state-settled-at）；
  // 尚未移入 Logbook 的还留在上方任务列表里（Logging Mode），这里不重复。
  const settledTasks = useMemo(
    () =>
      mixedTasks.filter(
        (t) =>
          (t.status === TaskStatus.COMPLETED || t.status === TaskStatus.CANCELLED) &&
          t.trashedAt === null &&
          isLogged(t),
      ),
    [mixedTasks, isLogged],
  );

  // 区域页：已移入 Logbook 的已完成项目一并在此展示，并按已归档分组收拢（See ADR 2026-12-15-area-heading-projects）。
  const settledProjects = useMemo(
    () =>
      areaId
        ? allProjects.filter(
            (p) =>
              p.areaId === areaId &&
              p.status === ProjectStatus.COMPLETED &&
              p.trashedAt === null &&
              isLogged(p),
          )
        : [],
    [areaId, allProjects, isLogged],
  );

  // Quick Find / 通知 Reveal 指向本容器内的已了结条目时自动展开该区（对齐 Things 3）。
  useEffect(() => {
    if (!revealId || expanded || !ownerId) return;
    if (
      settledTasks.some((task) => task.id === revealId) ||
      settledProjects.some((project) => project.id === revealId)
    ) {
      setCompletedPanelExpanded(ownerId, true);
    }
  }, [revealId, expanded, settledTasks, settledProjects, ownerId, setCompletedPanelExpanded]);

  const archivedHeadings = useMemo(
    () => allHeadings.filter((h) => h.status === HeadingStatus.COMPLETED),
    [allHeadings],
  );

  // 与未了结列表一致：独立已了结条目在前，已归档分组及其项目与任务在后（组内项目在上、任务在下）。
  // 各段按了结时间倒序，同一时刻保持原列表顺序。
  const entries = useMemo(() => {
    const archivedHeadingIds = new Set(archivedHeadings.map((h) => h.id));
    const groupedTasks: Record<string, TaskResponseDto[]> = {};
    const groupedProjects: Record<string, ProjectResponseDto[]> = {};
    const result: SettledEntry[] = [];
    for (const project of settledProjects) {
      if (project.headingId && archivedHeadingIds.has(project.headingId)) {
        (groupedProjects[project.headingId] ??= []).push(project);
      } else {
        result.push({ kind: 'project', project, at: project.completedAt ?? '' });
      }
    }
    for (const task of settledTasks) {
      if (task.headingId && archivedHeadingIds.has(task.headingId)) {
        (groupedTasks[task.headingId] ??= []).push(task);
      } else {
        result.push({ kind: 'task', task, at: task.completedAt ?? '' });
      }
    }
    for (const heading of archivedHeadings) {
      const projects = (groupedProjects[heading.id] ?? []).sort(
        byRecentFirst((p) => p.completedAt ?? ''),
      );
      const tasks = (groupedTasks[heading.id] ?? []).sort(
        byRecentFirst((t) => t.completedAt ?? ''),
      );
      result.push({ kind: 'heading', heading, projects, tasks, at: heading.completedAt ?? '' });
    }
    return result.sort((a, b) => {
      const aIsHeading = a.kind === 'heading';
      const bIsHeading = b.kind === 'heading';
      if (aIsHeading !== bIsHeading) return aIsHeading ? 1 : -1;
      return b.at.localeCompare(a.at);
    });
  }, [settledProjects, settledTasks, archivedHeadings]);

  // Loading or error: silently hide (don't block the active task area).
  if (isLoading || isError) return null;

  // No settled entries and no archived headings: hide the entire panel.
  if (settledProjects.length === 0 && settledTasks.length === 0 && archivedHeadings.length === 0) {
    return null;
  }

  const handleToggle = (task: TaskResponseDto) => {
    // 撤销了结：已完成 → 重开；已取消 → 撤销取消。
    const mutation = task.status === TaskStatus.CANCELLED ? uncancelTask : uncompleteTask;
    mutation.mutate(task.id, {
      onError: () => toast.error(t('common:operationFailed')),
    });
  };

  const totalCount = settledProjects.length + settledTasks.length + archivedHeadings.length;

  const renderProject = (project: ProjectResponseDto) => (
    <ProjectFeedRow
      key={project.id}
      item={project}
      showScheduledBadge={false}
      selectionState={selectedId === project.id ? 'selected' : 'idle'}
      settledDateBadge={
        project.completedAt ? (
          <SettledDateBadge date={project.completedAt} className="text-primary" />
        ) : undefined
      }
    />
  );

  const renderTask = (task: TaskResponseDto) => (
    <TaskItem
      key={task.id}
      task={task}
      selectionState={
        expandedId === task.id ? 'expanded' : selectedId === task.id ? 'selected' : 'idle'
      }
      onRowClick={() => handleRowClick(task.id)}
      onToggleComplete={() => handleToggle(task)}
      settledDateBadge={
        task.completedAt ? (
          <SettledDateBadge date={task.completedAt} className="text-primary" />
        ) : undefined
      }
    />
  );

  return (
    <div className="flex flex-col pt-4">
      <button
        type="button"
        onClick={() => setCompletedPanelExpanded(ownerId, !expanded)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/40"
        aria-expanded={expanded}
      >
        <ChevronRight
          className={cn('size-4 transition-transform', expanded && 'rotate-90')}
        />
        <span>{t('settled')}</span>
        <span className="text-xs">{totalCount}</span>
      </button>

      {/* 与按钮之间的间距放在折叠区内，随高度一起收起。 */}
      <Collapse open={expanded} className="pt-1">
        <div className="flex flex-col" onClick={handleBlankClick}>
          {entries.map((entry) =>
            entry.kind === 'project' ? (
              renderProject(entry.project)
            ) : entry.kind === 'task' ? (
              renderTask(entry.task)
            ) : (
              <section key={entry.heading.id} className="mt-2">
                <ProjectHeadingRow heading={entry.heading} />
                <div className="flex flex-col">
                  {entry.projects.length > 0 && (
                    <div className={entry.tasks.length > 0 ? 'mb-1.5 flex flex-col' : 'flex flex-col'}>
                      {entry.projects.map(renderProject)}
                    </div>
                  )}
                  {entry.tasks.map(renderTask)}
                </div>
              </section>
            ),
          )}
        </div>
      </Collapse>
    </div>
  );
}
