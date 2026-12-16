import * as React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import type { SmartListResponseDto } from '@taskora/shared';
import {
  useCreateSmartList,
  useDeleteSmartList,
  useFeatureEnabled,
  useReorderSmartLists,
  useSmartListCountsQuery,
  useSmartListsQuery,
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
import { sidebarRowClass } from '@/components/layout/sidebarRowClass';
import { cn } from '@/lib/utils';
import { smartListColorClass, smartListIconComponent } from './smartListTheme';

interface RowProps {
  list: SmartListResponseDto;
  count?: number;
  variant: 'sidebar' | 'home';
  onEdit: (list: SmartListResponseDto) => void;
  onDuplicate: (list: SmartListResponseDto) => void;
  onRequestDelete: (list: SmartListResponseDto) => void;
}

function SortableSmartListRow({
  list,
  count,
  variant,
  onEdit,
  onDuplicate,
  onRequestDelete,
}: RowProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: list.id,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const Icon = smartListIconComponent(list.icon);
  const iconColor = smartListColorClass(list.color);
  const to = `/smart-lists/${list.id}`;
  const showCount = list.showCount && count !== undefined && count > 0;

  if (variant === 'home') {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className={cn('group relative flex items-center', isDragging && 'z-10 opacity-70')}
      >
        <Link
          to={to}
          data-smart-list-row={list.id}
          {...attributes}
          {...listeners}
          className="flex min-h-[48px] flex-1 items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors active:bg-accent"
        >
          <Icon className={cn('h-5 w-5 shrink-0', iconColor)} />
          <span className="flex-1 truncate">{list.title}</span>
          {showCount && (
            <span aria-hidden className="text-sm tabular-nums text-muted-foreground">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </Link>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('common:more')}
              className="h-11 w-11 shrink-0 text-muted-foreground"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => onEdit(list)}>
              <Pencil className="h-4 w-4" />
              {t('smartList:editRules')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDuplicate(list)}>
              <Copy className="h-4 w-4" />
              {t('smartList:duplicate')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => onRequestDelete(list)}
            >
              <Trash2 className="h-4 w-4" />
              {t('common:delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      className={cn('group relative flex items-center', isDragging && 'z-10 opacity-70')}
    >
      <NavLink
        to={to}
        data-sidebar-nav={to}
        data-smart-list-row={list.id}
        {...attributes}
        {...listeners}
        className={({ isActive }) => cn(sidebarRowClass(isActive), 'flex-1 pr-7')}
      >
        <Icon className={cn('h-4 w-4 shrink-0', iconColor)} />
        <span className="truncate">{list.title}</span>
        {showCount && (
          <span className="ml-auto pl-1 text-meta font-normal tabular-nums text-muted-foreground">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </NavLink>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('common:more')}
            className={cn(
              'absolute right-1 h-6 w-6 text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent group-hover:opacity-100 focus-visible:opacity-100',
              menuOpen && 'opacity-100',
            )}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => onEdit(list)}>
            <Pencil className="h-4 w-4" />
            {t('smartList:editRules')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onDuplicate(list)}>
            <Copy className="h-4 w-4" />
            {t('smartList:duplicate')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => onRequestDelete(list)}
          >
            <Trash2 className="h-4 w-4" />
            {t('common:delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Direct Sidebar & Mobile Home section for Smart Lists (between Utilities and Areas/Projects).
 * Automatically hidden when the `smartLists` Optional Feature is disabled or when zero lists exist.
 * See ADR 2026-12-16-smart-lists.
 */
export function SidebarSmartListSection({ variant = 'sidebar' }: { variant?: 'sidebar' | 'home' }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const enabled = useFeatureEnabled('smartLists');
  const { data: lists = [] } = useSmartListsQuery({ enabled });
  const counts = useSmartListCountsQuery({ enabled: enabled && lists.length > 0 });
  const openEditor = useUiInteractionStore((s) => s.openSmartListEditor);
  const createSmartList = useCreateSmartList();
  const deleteSmartList = useDeleteSmartList();
  const reorderSmartLists = useReorderSmartLists();

  const [deleting, setDeleting] = React.useState<SmartListResponseDto | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 5 } }),
  );

  if (!enabled || lists.length === 0) return null;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = lists.findIndex((item) => item.id === active.id);
    const newIndex = lists.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const nextOrder = arrayMove(lists, oldIndex, newIndex).map((item) => item.id);
    reorderSmartLists.mutate(nextOrder, {
      onError: () => toast.error(t('common:operationFailed')),
    });
  };

  const handleDuplicate = (list: SmartListResponseDto) => {
    createSmartList.mutate(
      {
        title: `${list.title}${t('smartList:duplicateSuffix')}`,
        icon: list.icon,
        color: list.color,
        rules: list.rules,
        showCount: list.showCount,
      },
      {
        onSuccess: (created) => navigate(`/smart-lists/${created.id}`),
        onError: () => toast.error(t('common:duplicateFailed')),
      },
    );
  };

  const handleConfirmDelete = () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    deleteSmartList.mutate(target.id, {
      onSuccess: () => {
        if (pathname === `/smart-lists/${target.id}`) {
          navigate('/today', { replace: true });
        }
      },
      onError: () => toast.error(t('common:deleteFailed')),
    });
  };

  return (
    <>
      <div
        data-smart-lists-section=""
        className={variant === 'home' ? 'flex flex-col' : 'mt-4 flex flex-col gap-px'}
      >
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={lists.map((l) => l.id)} strategy={verticalListSortingStrategy}>
            {lists.map((list) => (
              <SortableSmartListRow
                key={list.id}
                list={list}
                count={counts[list.id]}
                variant={variant}
                onEdit={(item) => openEditor({ mode: 'edit', smartListId: item.id })}
                onDuplicate={handleDuplicate}
                onRequestDelete={setDeleting}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('smartList:deleteConfirmTitle', { title: deleting?.title ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('smartList:deleteConfirmDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('common:cancel')}
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete}>
              {t('smartList:deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
