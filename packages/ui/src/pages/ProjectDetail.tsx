import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ProjectStatus } from '@taskora/shared';

import {
  markNewInTodaySeen,
  useLaterTaskKind,
  useProjectQuery,
  useProjectsQuery,
  useUpdateProject,
} from '@taskora/api';
import { useUiInteractionStore } from '@taskora/api';
import { useEffectiveTags, useTasksQuery } from '@taskora/api';
import { useProjectHeadingsQuery } from '@taskora/api';
import { ProjectTaskLayout } from '@/components/project/ProjectTaskLayout';
import { ProjectMetaRow } from '@/components/project/ProjectMetaRow';
import { ProjectSettledTasks } from '@/components/project/ProjectSettledTasks';
import { InlineTitleEdit } from '@/components/common/InlineTitleEdit';
import { ProjectProgressRing } from '@/components/project/ProjectProgressRing';
import { ProjectMoreMenu } from '@/components/project/ProjectContextMenu';
import { useProjectCompletion } from '@/components/project/useProjectCompletion';
import { MarkdownNotesEditor } from '@/components/common/MarkdownNotesEditor';
import { LaterItemsToggle } from '@/components/common/LaterItemsToggle';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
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

  return (
    <div className="flex flex-col gap-4">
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
        {project && (
          <ProjectMoreMenu
            project={project}
            current={project}
            variant={project.trashedAt != null ? 'trash' : 'default'}
          />
        )}
      </div>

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
          hiddenTaskIds={hideLater ? laterTaskIds : null}
        />
      )}

      {project && !isLoading && !isError ? (
        <LaterItemsToggle count={laterCount} hidden={hideLater} onToggle={toggleLaterItems} />
      ) : null}

      <ProjectSettledTasks projectId={id ?? ''} defaultExpanded={isCompletedProject} />
      {completion.dialog}
    </div>
  );
}
