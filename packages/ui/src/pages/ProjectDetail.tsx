import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GitBranch, Kanban, List } from 'lucide-react';
import { isTaskBlocked, ProjectStatus, ProjectViewMode } from '@taskora/shared';

import {
  markNewInTodaySeen,
  useFeatureEnabled,
  useLaterTaskKind,
  useProjectQuery,
  useProjectsQuery,
  useUpdateProject,
} from '@taskora/api';
import { useUiInteractionStore } from '@taskora/api';
import { useEffectiveTags, useTasksQuery } from '@taskora/api';
import { useProjectHeadingsQuery } from '@taskora/api';
import { ProjectTaskLayout } from '@/components/project/ProjectTaskLayout';
import { ProjectBoardLayout } from '@/components/project/ProjectBoardLayout';
import { ProjectGraphLayout } from '@/components/project/ProjectGraphLayout';
import { ProjectSettledDrawer } from '@/components/project/ProjectSettledDrawer';
import { ProjectMetaRow } from '@/components/project/ProjectMetaRow';
import { ProjectSettledTasks } from '@/components/project/ProjectSettledTasks';
import { InlineTitleEdit } from '@/components/common/InlineTitleEdit';
import { ProjectProgressRing } from '@/components/project/ProjectProgressRing';
import { ProjectMoreMenu } from '@/components/project/ProjectContextMenu';
import { useProjectCompletion } from '@/components/project/useProjectCompletion';
import { MarkdownNotesEditor } from '@/components/common/MarkdownNotesEditor';
import { BlockedItemsToggle } from '@/components/common/BlockedItemsToggle';
import { LaterItemsToggle } from '@/components/common/LaterItemsToggle';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export default function ProjectDetail() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const pendingAutoEditId = useUiInteractionStore((s) => s.pendingAutoEditId);
  const clearPendingAutoEditId = useUiInteractionStore((s) => s.clearPendingAutoEditId);
  const autoEdit = pendingAutoEditId === id;
  useEffect(() => {
    if (autoEdit) clearPendingAutoEditId();
  }, [autoEdit, clearPendingAutoEditId]);
  // 打开新到项目即已读（New in Today）。
  useEffect(() => {
    if (id) markNewInTodaySeen('project', id);
  }, [id]);
  const { data: projects = [] } = useProjectsQuery();
  const foundInList = projects.find((p) => p.id === id);
  const {
    data: detail,
    isLoading: detailLoading,
    isError: detailError,
  } = useProjectQuery(id ?? '', {
    enabled: !foundInList,
  });
  const project = foundInList ?? detail;
  const { data: tasks = [], isLoading, isError } = useTasksQuery({ projectId: id });
  const effectiveTags = useEffectiveTags();
  const { visible, filtering, bar } = useTagFilter(tasks, effectiveTags.ofTask);
  const visibleTaskIds = useMemo(
    () => (filtering ? new Set(visible.map((task) => task.id)) : null),
    [filtering, visible],
  );
  const {
    data: headings = [],
    isLoading: headingsLoading,
    isError: headingsError,
  } = useProjectHeadingsQuery(id);
  const updateProject = useUpdateProject();
  const completion = useProjectCompletion();

  // Hide Later Items：稍后任务留在原位，隐藏时从列表里去掉；按钮计数跟随 Tag 过滤。
  const laterKindOf = useLaterTaskKind();
  const laterTaskIds = useMemo(
    () => new Set(tasks.filter((task) => laterKindOf(task) !== null).map((task) => task.id)),
    [tasks, laterKindOf],
  );
  const laterCount = useMemo(
    () => (filtering ? visible : tasks).filter((task) => laterTaskIds.has(task.id)).length,
    [filtering, visible, tasks, laterTaskIds],
  );
  const hideLater = project?.hideLaterItems === true;
  const toggleLaterItems = () => {
    if (!project) return;
    updateProject.mutate(
      { id: project.id, data: { hideLaterItems: !hideLater } },
      { onError: () => toast.error(t('common:saveFailed')) },
    );
  };

  // Hide Blocked Items（可选功能 taskDependencies）：同步字段 project.hideBlockedItems。
  // See ADR 2026-12-14-task-dependencies.
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const blockedTaskIds = useMemo(
    () =>
      depsEnabled
        ? new Set(tasks.filter((task) => isTaskBlocked(task)).map((task) => task.id))
        : new Set<string>(),
    [depsEnabled, tasks],
  );
  const blockedCount = useMemo(
    () =>
      depsEnabled
        ? (filtering ? visible : tasks).filter((task) => blockedTaskIds.has(task.id)).length
        : 0,
    [depsEnabled, filtering, visible, tasks, blockedTaskIds],
  );
  const hideBlocked = depsEnabled && project?.hideBlockedItems === true;
  const toggleBlockedItems = () => {
    if (!project) return;
    updateProject.mutate(
      { id: project.id, data: { hideBlockedItems: !hideBlocked } },
      { onError: () => toast.error(t('common:saveFailed')) },
    );
  };
  const hiddenTaskIds = useMemo(() => {
    if (!hideLater && !hideBlocked) return null;
    const merged = new Set<string>();
    if (hideLater) for (const taskId of laterTaskIds) merged.add(taskId);
    if (hideBlocked) for (const taskId of blockedTaskIds) merged.add(taskId);
    return merged;
  }, [hideLater, hideBlocked, laterTaskIds, blockedTaskIds]);

  const [notes, setNotes] = useState(project?.notes ?? '');
  useEffect(() => setNotes(project?.notes ?? ''), [project?.notes]);

  const commitNotes = () => {
    if (!project) return;
    if (notes !== (project.notes ?? '')) {
      updateProject.mutate(
        { id: project.id, data: { notes } },
        { onError: () => toast.error(t('common:saveFailed')) },
      );
    }
  };

  const isCompletedProject = project?.status === ProjectStatus.COMPLETED;
  const hideEmptyHint = isCompletedProject && (project?.taskCompletedCount ?? 0) > 0;

  // 可选功能开关：关闭时不改写 Project.viewMode，仅隐藏对应切换入口并回退列表渲染。
  // See ADR 2026-12-14-optional-feature-registry, 2026-12-14-project-board-view & 2026-12-14-task-dependency-graph-canvas.
  const boardFeatureEnabled = useFeatureEnabled('projectBoard');
  const isBoardView = boardFeatureEnabled && project?.viewMode === ProjectViewMode.BOARD;
  const isGraphView = depsEnabled && project?.viewMode === ProjectViewMode.GRAPH;
  const isListView = !isBoardView && !isGraphView;

  useLayoutEffect(() => {
    const ui = useUiInteractionStore.getState();
    ui.setBoardCanvasActive(isBoardView);
    ui.setGraphCanvasActive(isGraphView);
    return () => {
      const latest = useUiInteractionStore.getState();
      latest.setBoardCanvasActive(false);
      latest.setGraphCanvasActive(false);
    };
  }, [isBoardView, isGraphView]);

  const setViewMode = (mode: ProjectViewMode) => {
    if (!project || project.viewMode === mode) return;
    updateProject.mutate(
      { id: project.id, data: { viewMode: mode } },
      { onError: () => toast.error(t('common:saveFailed')) },
    );
  };

  const viewSwitcher =
    project && (boardFeatureEnabled || depsEnabled) ? (
      <div
        role="group"
        aria-label={t('project:viewModeSwitch')}
        className="flex items-center rounded-md bg-muted/80 p-0.5"
      >
        <Hint label={t('project:viewModeList')}>
          <button
            type="button"
            aria-label={t('project:viewModeList')}
            aria-pressed={isListView}
            onClick={() => setViewMode(ProjectViewMode.LIST)}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-sm transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isListView
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <List className="h-4 w-4" />
          </button>
        </Hint>
        {boardFeatureEnabled && (
          <Hint label={t('project:viewModeBoard')}>
            <button
              type="button"
              aria-label={t('project:viewModeBoard')}
              aria-pressed={isBoardView}
              onClick={() => setViewMode(ProjectViewMode.BOARD)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-sm transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isBoardView
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Kanban className="h-4 w-4" />
            </button>
          </Hint>
        )}
        {depsEnabled && (
          <Hint label={t('project:viewModeGraph')}>
            <button
              type="button"
              aria-label={t('project:viewModeGraph')}
              aria-pressed={isGraphView}
              onClick={() => setViewMode(ProjectViewMode.GRAPH)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-sm transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isGraphView
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <GitBranch className="h-4 w-4" />
            </button>
          </Hint>
        )}
      </div>
    ) : null;

  const headerRow = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {project ? (
          <ProjectProgressRing
            total={project.taskTotalCount}
            completed={project.taskCompletedCount}
            projectStatus={project.status}
            start={project.start}
            onToggle={() => completion.toggle(project)}
          />
        ) : null}
        {project ? (
          <InlineTitleEdit
            value={project.title}
            placeholder={t('project:newItemPlaceholder')}
            autoFocusAndSelect={autoEdit}
            onSubmit={(next) => {
              if (!project) return;
              updateProject.mutate(
                { id: project.id, data: { title: next } },
                {
                  onError: () => toast.error(t('common:saveFailed')),
                },
              );
            }}
          />
        ) : detailError && !detailLoading ? (
          <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
        ) : (
          <h1 className="text-title-1">{t('project:defaultTitle')}</h1>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {viewSwitcher}
        {project && (
          <ProjectMoreMenu
            project={project}
            current={project}
            variant={project.trashedAt != null ? 'trash' : 'default'}
          />
        )}
      </div>
    </div>
  );

  if (isBoardView) {
    return (
      <div className="flex flex-col gap-4 md:min-h-0 md:flex-1">
        {/* 页头沿用与列表视图完全一致的居中 max-w-3xl 宽度与间距，切换 List ↔ Board 时标题与切换按钮位置不变，仅下方看板列铺满全宽。See ADR 2026-12-14-project-board-surface-contract. */}
        <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-4 px-4 md:px-12">
          {headerRow}
          {project ? <ProjectMetaRow project={project} /> : null}
          {project ? (
            <div className="max-h-28 overflow-y-auto">
              <MarkdownNotesEditor
                value={notes}
                onChange={setNotes}
                onBlurCommit={commitNotes}
                placeholder={t('project:notePlaceholder')}
              />
            </div>
          ) : null}
          {!isLoading && !isError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <TagFilterBar {...bar} />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {project ? (
                  <LaterItemsToggle
                    count={laterCount}
                    hidden={hideLater}
                    onToggle={toggleLaterItems}
                    className="h-7 py-0 text-meta"
                  />
                ) : null}
                {project && depsEnabled ? (
                  <BlockedItemsToggle
                    count={blockedCount}
                    hidden={hideBlocked}
                    onToggle={toggleBlockedItems}
                    className="h-7 py-0 text-meta"
                  />
                ) : null}
                <ProjectSettledDrawer projectId={id ?? ''} defaultOpen={isCompletedProject} />
              </div>
            </div>
          )}
        </div>

        {isLoading || headingsLoading ? null : isError || headingsError ? (
          <p className="mx-auto max-w-3xl py-8 text-center text-sm text-destructive">
            {t('common:loadFailed')}
          </p>
        ) : (
          <ProjectBoardLayout
            projectId={id ?? ''}
            tasks={tasks}
            headings={headings}
            visibleTaskIds={visibleTaskIds}
            filteredEmptyHint={t('tag:filterEmpty')}
            hiddenTaskIds={hiddenTaskIds}
          />
        )}
        {completion.dialog}
      </div>
    );
  }

  if (isGraphView) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        {/* 全屏依赖图画布铺满主区（含页头下方），展示全部未移入任务（忽略 hideLaterItems / hideBlockedItems 保持依赖链路完整）。See ADR 2026-12-14-task-dependency-graph-canvas. */}
        <div className="absolute inset-0">
          {isLoading || headingsLoading ? null : isError || headingsError ? (
            <p className="mx-auto max-w-3xl pt-32 text-center text-sm text-destructive">
              {t('common:loadFailed')}
            </p>
          ) : (
            <ProjectGraphLayout
              projectId={id ?? ''}
              tasks={tasks}
              headings={headings}
            />
          )}
        </div>

        {/* 悬浮页头只保留标题这一行，与 List 视图保持完全一致的 max-w-3xl 宽度与像素位置；两侧空白区 pointer-events-none 穿透给画布。 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto w-full max-w-3xl px-4 pt-2 md:px-12 md:pt-[max(0.5rem,calc(2.5rem-var(--titlebar-h,0px)))]">
          <div className="pointer-events-auto -mx-4 -mt-2.5 rounded-2xl border border-border/45 bg-background/80 px-4 py-2.5 shadow-[0_1px_3px_hsl(var(--shadow-color)/0.04)] backdrop-blur-md">
            {headerRow}
          </div>
        </div>
        {completion.dialog}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {headerRow}

      {project ? <ProjectMetaRow project={project} /> : null}

      {project ? (
        <MarkdownNotesEditor
          value={notes}
          onChange={setNotes}
          onBlurCommit={commitNotes}
          placeholder={t('project:notePlaceholder')}
        />
      ) : null}

      {!isLoading && !isError && <TagFilterBar {...bar} />}

      {isLoading || headingsLoading ? null : isError || headingsError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : (
        <ProjectTaskLayout
          projectId={id ?? ''}
          tasks={tasks}
          headings={headings}
          emptyHint={hideEmptyHint ? null : t('project:noTasks')}
          visibleTaskIds={visibleTaskIds}
          filteredEmptyHint={t('tag:filterEmpty')}
          hiddenTaskIds={hiddenTaskIds}
        />
      )}

      {project && !isLoading && !isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <LaterItemsToggle count={laterCount} hidden={hideLater} onToggle={toggleLaterItems} />
          {depsEnabled && (
            <BlockedItemsToggle
              count={blockedCount}
              hidden={hideBlocked}
              onToggle={toggleBlockedItems}
            />
          )}
        </div>
      ) : null}

      <ProjectSettledTasks projectId={id ?? ''} defaultExpanded={isCompletedProject} />
      {completion.dialog}
    </div>
  );
}
