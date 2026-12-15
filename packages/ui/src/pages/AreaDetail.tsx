import { Layers } from 'lucide-react';
import * as React from 'react';
import { useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { isTaskBlocked, ProjectStatus } from '@taskora/shared';
import type { FeedItem } from '@taskora/shared';

import {
  useAreaHeadingsQuery,
  useAreasQuery,
  useEffectiveTags,
  useFeatureEnabled,
  useIsLogged,
  useLaterProjectKind,
  useLaterTaskKind,
  useProjectsQuery,
  useTaskRowSelection,
  useTasksQuery,
  useUiInteractionStore,
  useUpdateArea,
} from '@taskora/api';
import { LaterItemSections } from '@/components/project/LaterItemSections';
import { projectFeedItem, taskFeedItem } from '@/components/feed/feedItems';
import { BlockedItemsToggle } from '@/components/common/BlockedItemsToggle';
import { LaterItemsToggle } from '@/components/common/LaterItemsToggle';
import { Collapse } from '@/components/ui/collapse';
import { flashRevealedRows } from '../lib/laterReveal';
import { ProjectTaskLayout } from '@/components/project/ProjectTaskLayout';
import { ProjectSettledTasks } from '@/components/project/ProjectSettledTasks';
import { EmptyState } from '@/components/common/EmptyState';
import { InlineTitleEdit } from '@/components/common/InlineTitleEdit';
import { AreaMoreMenu } from '@/components/area/AreaMoreMenu';
import { AreaMetaRow } from '@/components/area/AreaMetaRow';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { toast } from 'sonner';

export default function AreaDetail() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const pendingAutoEditId = useUiInteractionStore((s) => s.pendingAutoEditId);
  const clearPendingAutoEditId = useUiInteractionStore((s) => s.clearPendingAutoEditId);
  const autoEdit = pendingAutoEditId === id;
  useEffect(() => {
    if (autoEdit) clearPendingAutoEditId();
  }, [autoEdit, clearPendingAutoEditId]);
  const { data: areas = [] } = useAreasQuery();
  const area = areas.find((a) => a.id === id);
  const { data: allProjects = [] } = useProjectsQuery();
  const kindOf = useLaterProjectKind();
  const taskKindOf = useLaterTaskKind();
  const isLogged = useIsLogged();
  // 已移入 Logbook 的已完成项目不显示；尚未移入的留在原位（Logging Mode）
  const shownProject = React.useCallback(
    (p: { status: ProjectStatus; completedAt: string | null }) =>
      p.status !== ProjectStatus.COMPLETED || !isLogged(p),
    [isLogged],
  );
  const areaProjects = useMemo(
    () => allProjects.filter((p) => p.areaId === id),
    [allProjects, id],
  );
  const layoutProjects = useMemo(
    () => areaProjects.filter(shownProject),
    [areaProjects, shownProject],
  );
  const { data: tasks = [], isLoading, isError } = useTasksQuery({ areaId: id });
  const {
    data: headings = [],
    isLoading: headingsLoading,
    isError: headingsError,
  } = useAreaHeadingsQuery(id);
  // Tag 过滤（tags-things3 issue 05）：项目与任务各按有效 Tag 判定，过滤栏合并两者的选项。
  const effectiveTags = useEffectiveTags();
  const filterItems = useMemo(
    () => [
      ...layoutProjects.map((project) => ({ project, task: null })),
      ...tasks.map((task) => ({ project: null, task })),
    ],
    [layoutProjects, tasks],
  );
  const effectiveOfItem = React.useCallback(
    (item: (typeof filterItems)[number]) =>
      item.project ? effectiveTags.ofProject(item.project) : effectiveTags.ofTask(item.task!),
    [effectiveTags],
  );
  const { visible, filtering, bar } = useTagFilter(filterItems, effectiveOfItem);
  const visibleProjects = useMemo(
    () => visible.flatMap((item) => (item.project ? [item.project] : [])),
    [visible],
  );
  const visibleTasks = useMemo(
    () => visible.flatMap((item) => (item.task ? [item.task] : [])),
    [visible],
  );
  const shownAreaProjects = filtering ? visibleProjects : areaProjects;
  // 区域直属的稍后任务不在「任务」段，与稍后项目一起混排在下方「计划」/「某天」小节。
  const activeTasks = useMemo(
    () => visibleTasks.filter((task) => taskKindOf(task) === null),
    [visibleTasks, taskKindOf],
  );
  const laterItems = useMemo(
    () => [
      ...shownAreaProjects.filter((p) => kindOf(p) !== null).map(projectFeedItem),
      ...visibleTasks.filter((task) => taskKindOf(task) !== null).map(taskFeedItem),
    ],
    [shownAreaProjects, visibleTasks, kindOf, taskKindOf],
  );
  const laterItemKind = React.useCallback(
    (item: FeedItem) => (item.type === 'project' ? kindOf(item) : taskKindOf(item)),
    [kindOf, taskKindOf],
  );
  const updateArea = useUpdateArea();
  const hideLater = area?.hideLaterItems === true;
  const toggleLaterItems = () => {
    if (!area) return;
    updateArea.mutate(
      { id: area.id, data: { hideLaterItems: !hideLater } },
      { onError: () => toast.error(t('common:saveFailed')) },
    );
  };
  const { expandedId } = useTaskRowSelection();
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const hideBlocked = depsEnabled && area?.hideBlockedItems === true;
  const blockedCount = useMemo(
    () => (depsEnabled ? activeTasks.filter((task) => isTaskBlocked(task)).length : 0),
    [depsEnabled, activeTasks],
  );
  const laterProjectIds = useMemo(() => {
    const ids = layoutProjects.filter((p) => kindOf(p) !== null).map((p) => p.id);
    return ids.length > 0 ? new Set(ids) : null;
  }, [layoutProjects, kindOf]);
  const laterTaskIds = useMemo(
    () => new Set(tasks.filter((task) => taskKindOf(task) !== null).map((task) => task.id)),
    [tasks, taskKindOf],
  );
  const blockedTaskIds = useMemo(
    () =>
      depsEnabled
        ? new Set(tasks.filter((task) => isTaskBlocked(task)).map((task) => task.id))
        : new Set<string>(),
    [depsEnabled, tasks],
  );
  // 区域页的稍后任务与稍后项目在下方「计划」/「某天」小节展示，不出现在上方分组区；
  // 经 hiddenTaskIds / hiddenProjectIds 传给 ProjectTaskLayout，拖拽写回布局时按原位合并回去。
  const hiddenTaskIds = useMemo(() => {
    if (laterTaskIds.size === 0 && (!hideBlocked || blockedTaskIds.size === 0)) return null;
    const merged = new Set<string>(laterTaskIds);
    if (hideBlocked) {
      for (const taskId of blockedTaskIds) {
        if (taskId !== expandedId) merged.add(taskId);
      }
    }
    return merged;
  }, [laterTaskIds, hideBlocked, blockedTaskIds, expandedId]);
  const visibleTaskIds = useMemo(
    () => (filtering ? new Set(visibleTasks.map((task) => task.id)) : null),
    [filtering, visibleTasks],
  );
  const visibleProjectIds = useMemo(
    () => (filtering ? new Set(visibleProjects.map((project) => project.id)) : null),
    [filtering, visibleProjects],
  );
  const toggleBlockedItems = () => {
    if (!area) return;
    updateArea.mutate(
      { id: area.id, data: { hideBlockedItems: !hideBlocked } },
      { onError: () => toast.error(t('common:saveFailed')) },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Layers aria-hidden className="h-7 w-7 shrink-0 text-muted-foreground" />
          {area ? (
            <InlineTitleEdit
              value={area.title}
              placeholder={t('area:newItemPlaceholder')}
              autoFocusAndSelect={autoEdit}
              onSubmit={(next) => {
                if (!area) return;
                updateArea.mutate(
                  { id: area.id, data: { title: next } },
                  {
                    onError: () => toast.error(t('common:saveFailed')),
                  },
                );
              }}
            />
          ) : (
            <h1 className="text-title-1">{t('area:defaultTitle')}</h1>
          )}
        </div>
        {area && <AreaMoreMenu area={area} />}
      </div>

      {area ? <AreaMetaRow area={area} /> : null}

      {!isLoading && !isError && <TagFilterBar {...bar} />}
      {filtering && visible.length === 0 && <EmptyState hint={t('tag:filterEmpty')} />}

      {isLoading || headingsLoading ? null : isError || headingsError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : (
        // 活跃项目与直属任务统一按 Heading 块内分层展示（项目在上、任务在下，See ADR 2026-12-15-area-heading-projects）。
        <ProjectTaskLayout
          areaId={id ?? ''}
          projects={layoutProjects}
          tasks={tasks}
          headings={headings}
          emptyHint={null}
          visibleProjectIds={visibleProjectIds}
          visibleTaskIds={visibleTaskIds}
          hiddenProjectIds={laterProjectIds}
          hiddenTaskIds={hiddenTaskIds}
          selectionRank={1}
        />
      )}

      {/* 稍后项放在页面最下方（活跃项目与任务之后），可整块隐藏（Hide Later Items）。
          与上方的间距放进 pt 随高度一起收起（-mt 抵掉外层 gap），卸载时不跳；
          按区域 key，切换区域不播放。 */}
      {laterItems.length > 0 && (
        <Collapse
          key={id}
          open={!hideLater}
          reveal
          onOpen={flashRevealedRows}
          className="-mt-4 flex flex-col gap-4 pt-4"
        >
          <LaterItemSections items={laterItems} kindOf={laterItemKind} selectionRank={2} />
        </Collapse>
      )}
      {area && !isLoading && !isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <LaterItemsToggle count={laterItems.length} hidden={hideLater} onToggle={toggleLaterItems} />
          {depsEnabled && (
            <BlockedItemsToggle
              count={blockedCount}
              hidden={hideBlocked}
              onToggle={toggleBlockedItems}
            />
          )}
        </div>
      ) : null}

      {id ? <ProjectSettledTasks areaId={id} /> : null}
    </div>
  );
}
