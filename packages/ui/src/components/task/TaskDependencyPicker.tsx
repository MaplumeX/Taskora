import * as React from 'react';
import { Link2, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { blockedByCreatesCycle, type TaskResponseDto } from '@taskora/shared';
import { useProjectsQuery, useTasksQuery } from '@taskora/api';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface Props {
  task: TaskResponseDto;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelectPredecessor: (predecessorId: string) => void;
  trigger: React.ReactNode;
}

/**
 * Searchable predecessor picker: prioritizes same-project tasks, supports cross-project
 * search, and filters out self and cycle-forming candidates before write.
 * See ADR 2026-12-14-task-dependencies.
 */
export function TaskDependencyPicker({
  task,
  open: controlledOpen,
  onOpenChange,
  onSelectPredecessor,
  trigger,
}: Props) {
  const { t } = useTranslation();
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const [query, setQuery] = React.useState('');
  const { data: tasks = [], isLoading } = useTasksQuery({ completed: false }, { enabled: open });
  const { data: projects = [] } = useProjectsQuery();

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const projectTitles = React.useMemo(
    () => new Map(projects.map((project) => [project.id, project.title])),
    [projects],
  );

  const existingIds = React.useMemo(() => new Set(task.blockedByIds ?? []), [task.blockedByIds]);

  const { sameProject, otherTasks } = React.useMemo(() => {
    const blockedByMap = new Map<string, string[]>(
      tasks.map((item) => [item.id, item.blockedByIds ?? []]),
    );
    const currentPreds = task.blockedByIds ?? [];
    const needle = query.trim().toLowerCase();

    const eligible = tasks.filter((candidate) => {
      if (candidate.id === task.id) return false;
      if (candidate.trashedAt != null) return false;
      if (existingIds.has(candidate.id)) return false;
      if (needle) {
        const titleMatch = candidate.title.toLowerCase().includes(needle);
        const projTitle = candidate.projectId
          ? (projectTitles.get(candidate.projectId) ?? '').toLowerCase()
          : '';
        if (!titleMatch && !projTitle.includes(needle)) return false;
      }
      return !blockedByCreatesCycle(task.id, [...currentPreds, candidate.id], (id) =>
        blockedByMap.get(id),
      );
    });

    if (!task.projectId) {
      return { sameProject: [] as TaskResponseDto[], otherTasks: eligible };
    }
    const same: TaskResponseDto[] = [];
    const others: TaskResponseDto[] = [];
    for (const candidate of eligible) {
      if (candidate.projectId === task.projectId) same.push(candidate);
      else others.push(candidate);
    }
    return { sameProject: same, otherTasks: others };
  }, [tasks, task.id, task.projectId, task.blockedByIds, existingIds, query, projectTitles]);

  const totalCount = sameProject.length + otherTasks.length;

  const renderRow = (candidate: TaskResponseDto) => {
    const projTitle =
      candidate.projectId && candidate.projectId !== task.projectId
        ? projectTitles.get(candidate.projectId)
        : undefined;
    return (
      <button
        key={candidate.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelectPredecessor(candidate.id);
          setOpen(false);
        }}
        className={cn(
          'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-body text-foreground transition-colors duration-fast hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
          'max-md:min-h-[44px]',
        )}
      >
        <span className="min-w-0 flex-1 truncate" title={candidate.title}>
          {candidate.title || t('task:newTaskPlaceholder')}
        </span>
        {projTitle && (
          <span
            className="max-w-[7rem] shrink-0 truncate rounded bg-muted px-1.5 py-0.5 text-meta text-muted-foreground"
            title={projTitle}
          >
            {projTitle}
          </span>
        )}
      </button>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 p-2"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <div className="relative mb-1.5 flex items-center">
          <Search
            className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('task:searchDependencyPlaceholder')}
            aria-label={t('task:searchDependencyPlaceholder')}
            autoFocus
            className="h-8 w-full rounded-md border border-input bg-background pl-7 pr-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-10"
          />
        </div>

        <div className="max-h-56 overflow-y-auto">
          {isLoading ? (
            <div className="py-4 text-center text-meta text-muted-foreground">
              {t('common:loading')}
            </div>
          ) : totalCount === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-5 text-center text-meta text-muted-foreground">
              <Link2 className="h-4 w-4 opacity-60" aria-hidden="true" />
              <span>{t('task:noDependencyMatches')}</span>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {sameProject.length > 0 && (
                <div>
                  <div className="px-2 pb-0.5 text-meta font-medium text-muted-foreground">
                    {t('task:sameProjectGroup')}
                  </div>
                  <div className="flex flex-col gap-0.5">{sameProject.map(renderRow)}</div>
                </div>
              )}
              {otherTasks.length > 0 && (
                <div>
                  {sameProject.length > 0 && (
                    <div className="px-2 pb-0.5 text-meta font-medium text-muted-foreground">
                      {t('task:otherTasksGroup')}
                    </div>
                  )}
                  <div className="flex flex-col gap-0.5">{otherTasks.map(renderRow)}</div>
                </div>
              )}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
