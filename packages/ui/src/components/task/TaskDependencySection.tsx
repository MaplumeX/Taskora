import * as React from 'react';
import { ArrowRight, CheckCircle2, Circle, Link2, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  isDependencyActive,
  TaskStatus,
  type TaskDependencyRef,
  type TaskResponseDto,
  type UpdateTaskDto,
} from '@taskora/shared';
import { useProjectsQuery, useRevealTask } from '@taskora/api';

import { cn } from '@/lib/utils';
import { TaskDependencyPicker } from './TaskDependencyPicker';

interface Props {
  task: TaskResponseDto;
  current: TaskResponseDto;
  onPatch: (data: UpdateTaskDto) => void;
}

/**
 * Inline predecessor & successor dependency manager inside TaskRowExpanded.
 * Hidden when empty (progressive disclosure); click any linked task to reveal it.
 * See ADR 2026-12-14-task-dependencies.
 */
export function TaskDependencySection({ current, onPatch }: Props) {
  const { t } = useTranslation();
  const revealTask = useRevealTask();
  const { data: projects = [] } = useProjectsQuery();

  const blockedBy = current.blockedBy ?? [];
  const blocks = current.blocks ?? [];
  const trashed = current.trashedAt != null;

  const projectTitles = React.useMemo(
    () => new Map(projects.map((project) => [project.id, project.title])),
    [projects],
  );

  if (blockedBy.length === 0 && blocks.length === 0) return null;

  const addPredecessor = (predId: string) => {
    const next = [...new Set([...(current.blockedByIds ?? []), predId])];
    onPatch({ blockedByIds: next });
  };

  const removePredecessor = (predId: string) => {
    const next = (current.blockedByIds ?? []).filter((id) => id !== predId);
    onPatch({ blockedByIds: next });
  };

  const renderStatusIcon = (dep: TaskDependencyRef) => {
    if (dep.trashedAt != null) {
      return <Trash2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
    }
    if (dep.status !== TaskStatus.ACTIVE) {
      return (
        <CheckCircle2
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      );
    }
    return <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  };

  const renderLinkRow = (dep: TaskDependencyRef, removable: boolean) => {
    const settled = dep.status !== TaskStatus.ACTIVE;
    const isTrashed = dep.trashedAt != null;
    const active = isDependencyActive(dep);
    const crossProjectTitle =
      dep.projectId && dep.projectId !== current.projectId
        ? projectTitles.get(dep.projectId)
        : undefined;

    return (
      <div
        key={dep.id}
        className="group/dep flex min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-1 hover:bg-muted/70 max-md:min-h-[40px]"
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void revealTask(dep.id, { allowTrash: isTrashed });
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {removable ? (
            renderStatusIcon(dep)
          ) : (
            <ArrowRight
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span
            title={dep.title}
            className={cn(
              'min-w-0 flex-1 truncate text-meta',
              active
                ? 'text-foreground'
                : settled
                  ? 'text-muted-foreground line-through'
                  : 'text-muted-foreground',
            )}
          >
            {dep.title || t('task:newTaskPlaceholder')}
          </span>
          {isTrashed && (
            <span className="shrink-0 text-meta text-muted-foreground">
              {t('task:dependencyTrashed')}
            </span>
          )}
          {crossProjectTitle && (
            <span
              className="max-w-[6.5rem] shrink-0 truncate rounded bg-muted px-1.5 py-0.5 text-meta text-muted-foreground"
              title={crossProjectTitle}
            >
              {crossProjectTitle}
            </span>
          )}
        </button>
        {removable && !trashed && (
          <button
            type="button"
            aria-label={t('task:removeDependency')}
            onClick={(e) => {
              e.stopPropagation();
              removePredecessor(dep.id);
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-70 transition-colors hover:bg-accent hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-9 max-md:w-9"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div data-testid="task-dependency-section" className="flex flex-col gap-2 pt-0.5">
      {blockedBy.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-2 px-1.5">
            <span className="inline-flex items-center gap-1 text-meta font-medium text-muted-foreground">
              <Link2 className="h-3 w-3" aria-hidden="true" />
              {t('task:blockedByLabel')}
            </span>
            {!trashed && (
              <TaskDependencyPicker
                task={current}
                onSelectPredecessor={addPredecessor}
                trigger={
                  <button
                    type="button"
                    aria-label={t('task:addDependency')}
                    className="inline-flex items-center gap-0.5 rounded-sm px-1 py-0.5 text-meta text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>{t('task:addDependency')}</span>
                  </button>
                }
              />
            )}
          </div>
          <div className="flex flex-col">{blockedBy.map((dep) => renderLinkRow(dep, true))}</div>
        </div>
      )}

      {blocks.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <div className="px-1.5 text-meta font-medium text-muted-foreground">
            {t('task:blocksLabel')}
          </div>
          <div className="flex flex-col">{blocks.map((dep) => renderLinkRow(dep, false))}</div>
        </div>
      )}
    </div>
  );
}
