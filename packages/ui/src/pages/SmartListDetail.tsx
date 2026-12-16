import * as React from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { TaskFeedItem } from '@taskora/shared';
import {
  useAreasQuery,
  useCreateSmartList,
  useDeleteSmartList,
  useEffectiveTags,
  useFeatureEnabled,
  useProjectsQuery,
  useSmartListQuery,
  useSmartListTasksQuery,
  useTagsQuery,
  useUiInteractionStore,
} from '@taskora/api';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GroupedFeedListView } from '@/components/feed/GroupedFeedListView';
import { taskFeedItem } from '@/components/feed/feedItems';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { formatSmartListRuleSummary } from '@/components/smart-list/ruleSummary';
import { smartListColorClass, smartListIconComponent } from '@/components/smart-list/smartListTheme';
import { useLingeringExpanded } from '../lib/useLingeringExpanded';
import { cn } from '@/lib/utils';

/**
 * Smart List detail view (`max-w-3xl` quiet paper surface via MainContent):
 * read-only dynamic task query with TagFilterBar narrowing,
 * Expanded Linger, keyboard Selection, and touch Multi-Select Mode.
 * See ADR 2026-12-16-smart-lists.
 */
export default function SmartListDetail() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const enabled = useFeatureEnabled('smartLists');
  const openEditor = useUiInteractionStore((s) => s.openSmartListEditor);
  const { data: smartList, isLoading: listLoading, isError: listError } = useSmartListQuery(id, {
    enabled,
  });
  const {
    data: rawTasks = [],
    isLoading: tasksLoading,
    isError: tasksError,
  } = useSmartListTasksQuery(id, { enabled: enabled && Boolean(smartList) });

  const { data: tags = [] } = useTagsQuery();
  const { data: projects = [] } = useProjectsQuery();
  const { data: areas = [] } = useAreasQuery();
  const effectiveTags = useEffectiveTags();
  const createSmartList = useCreateSmartList();
  const deleteSmartList = useDeleteSmartList();

  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const feedItems = React.useMemo<TaskFeedItem[]>(
    () => rawTasks.map((task) => taskFeedItem(task) as TaskFeedItem),
    [rawTasks],
  );
  const { visible, filtering, bar } = useTagFilter(feedItems, effectiveTags.ofFeedItem);
  const lingeringItems = useLingeringExpanded(visible, (item) => item.id);

  const ruleSummary = React.useMemo(() => {
    if (!smartList) return '';
    return formatSmartListRuleSummary(smartList.rules, t, {
      tagsById: new Map(tags.map((item) => [item.id, item])),
      projectsById: new Map(projects.map((item) => [item.id, item])),
      areasById: new Map(areas.map((item) => [item.id, item])),
    });
  }, [smartList, t, tags, projects, areas]);

  if (!enabled) return <Navigate to="/today" replace />;

  if (listLoading) return null;

  if (listError || !smartList) {
    return (
      <div className="mt-16 flex flex-col items-center justify-center gap-3 py-12 text-center">
        <p className="text-body text-muted-foreground">{t('smartList:notFound')}</p>
        <Button variant="ghost" onClick={() => navigate('/today')}>
          {t('smartList:backToToday')}
        </Button>
      </div>
    );
  }

  const Icon = smartListIconComponent(smartList.icon);
  const iconColor = smartListColorClass(smartList.color);

  const handleDuplicate = () => {
    createSmartList.mutate(
      {
        title: `${smartList.title}${t('smartList:duplicateSuffix')}`,
        icon: smartList.icon,
        color: smartList.color,
        rules: smartList.rules,
        showCount: smartList.showCount,
      },
      {
        onSuccess: (created) => navigate(`/smart-lists/${created.id}`),
        onError: () => toast.error(t('common:duplicateFailed')),
      },
    );
  };

  const handleConfirmDelete = () => {
    setConfirmDelete(false);
    deleteSmartList.mutate(smartList.id, {
      onSuccess: () => navigate('/today', { replace: true }),
      onError: () => toast.error(t('common:deleteFailed')),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2.5">
          <Icon className={cn('h-6 w-6 shrink-0', iconColor)} />
          <h1 className="min-w-0 flex-1 truncate text-title-1">{smartList.title}</h1>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => openEditor({ mode: 'edit', smartListId: smartList.id })}
            className="gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span className="max-sm:hidden">{t('smartList:editRules')}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('common:more')}
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onClick={() => openEditor({ mode: 'edit', smartListId: smartList.id })}
              >
                <Pencil className="h-4 w-4" />
                {t('smartList:editRules')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDuplicate}>
                <Copy className="h-4 w-4" />
                {t('smartList:duplicate')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-4 w-4" />
                {t('common:delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Quiet read-only rule summary bar */}
        <button
          type="button"
          title={ruleSummary}
          onClick={() => openEditor({ mode: 'edit', smartListId: smartList.id })}
          className="w-fit max-w-full truncate text-left text-meta text-muted-foreground transition-colors hover:text-foreground"
        >
          {ruleSummary}
        </button>
      </div>

      {/* Hide TagFilterBar when the smart list itself has zero tasks */}
      {!tasksLoading && !tasksError && feedItems.length > 0 && <TagFilterBar {...bar} />}

      {tasksLoading ? null : tasksError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : visible.length === 0 && lingeringItems.length === 0 ? (
        <div className="mt-16 flex flex-col items-center justify-center gap-3 py-12 text-center">
          <Icon aria-hidden className="h-12 w-12 text-muted-foreground/35" strokeWidth={1.25} />
          <p className="text-body text-muted-foreground">
            {filtering ? t('tag:filterEmpty') : t('smartList:emptyHint')}
          </p>
          {!filtering && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => openEditor({ mode: 'edit', smartListId: smartList.id })}
              className="mt-1 border border-border"
            >
              {t('smartList:editRules')}
            </Button>
          )}
        </div>
      ) : (
        <GroupedFeedListView
          items={visible}
          reorderable={false}
          magicPlus={false}
          emptyHint={filtering ? t('tag:filterEmpty') : t('smartList:emptyHint')}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('smartList:deleteConfirmTitle', { title: smartList.title })}
            </DialogTitle>
            <DialogDescription>{t('smartList:deleteConfirmDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              {t('common:cancel')}
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete}>
              {t('smartList:deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
