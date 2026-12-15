import * as React from 'react';
import {
  Archive,
  FolderInput,
  FolderTree,
  GripVertical,
  MoreHorizontal,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { HeadingStatus, ProjectStatus } from '@taskora/shared';
import type { ProjectHeadingResponseDto } from '@taskora/shared';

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
  useArchiveProjectHeading,
  useConvertProjectHeadingToProject,
  useDeleteProjectHeading,
  useMoveProjectHeading,
  useProjectsQuery,
  useUnarchiveProjectHeading,
  useUpdateProjectHeading,
} from '@taskora/api';
import { useSelectionStore, useUiInteractionStore } from '@taskora/api';
import { cn } from '@/lib/utils';
import { useIsDesktop } from '../../lib/use-media-query';
import { MenuItems, type MenuItem } from '@/components/common/MenuItems';
import { ActionSheet, ActionSheetContent, ActionSheetTrigger } from '@/components/ui/action-sheet';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FieldPickerDialog } from '@/components/common/FieldPicker';
import { HeadingMovePicker } from './HeadingMovePicker';

interface Props {
  heading: ProjectHeadingResponseDto;
  /** 键盘 Selection 停留在该 Heading 行时高亮（⌘K/⌫ 对其无效）。 */
  selected?: boolean;
  dragHandleProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  /** 看板列头形态：无底线，标题用 text-foreground 满足 bg-sidebar 上 >= 4.5:1 对比度（See ADR 2026-12-14-project-board-surface-contract）。 */
  variant?: 'list' | 'board';
}

export function ProjectHeadingRow({
  heading,
  selected = false,
  dragHandleProps,
  variant = 'list',
}: Props) {
  const { t } = useTranslation();
  const pendingAutoEditId = useUiInteractionStore((state) => state.pendingAutoEditId);
  const clearPendingAutoEditId = useUiInteractionStore((state) => state.clearPendingAutoEditId);
  const autoEdit = pendingAutoEditId === heading.id;
  const [editing, setEditing] = React.useState(autoEdit);
  const [draft, setDraft] = React.useState(heading.title);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = React.useState(false);
  const [convertOpen, setConvertOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [moveOpen, setMoveOpen] = React.useState(false);
  // 菜单关闭退场期间与移动选择器交接焦点：用 ref 镜像状态（幂等，StrictMode 下不被消费丢）
  const moveOpenRef = React.useRef(false);
  const setMovePickerOpen = React.useCallback((open: boolean) => {
    moveOpenRef.current = open;
    setMoveOpen(open);
  }, []);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const rowRef = React.useRef<HTMLDivElement>(null);
  const archived = heading.status === HeadingStatus.COMPLETED;
  const { data: allProjects = [] } = useProjectsQuery();
  const headingProjects = React.useMemo(
    () =>
      heading.areaId
        ? allProjects.filter(
            (project) => project.headingId === heading.id && project.trashedAt == null,
          )
        : [],
    [allProjects, heading.areaId, heading.id],
  );
  const hasProjects = headingProjects.length > 0;
  const hasActiveProjects = headingProjects.some(
    (project) => project.status === ProjectStatus.ACTIVE,
  );
  const owner = React.useMemo(
    () => ({ projectId: heading.projectId, areaId: heading.areaId }),
    [heading.projectId, heading.areaId],
  );
  const updateHeading = useUpdateProjectHeading(owner);
  const deleteHeading = useDeleteProjectHeading(owner);
  const convertHeading = useConvertProjectHeadingToProject(owner);
  const archiveHeading = useArchiveProjectHeading(owner);
  const unarchiveHeading = useUnarchiveProjectHeading(owner);
  const moveHeading = useMoveProjectHeading(owner);
  const isDesktop = useIsDesktop();

  React.useEffect(() => {
    if (!autoEdit) return;
    setEditing(true);
    clearPendingAutoEditId();
  }, [autoEdit, clearPendingAutoEditId]);

  // Quick Find 打开 Heading：该行成为 Selection 并滚到视野中央，一次性。
  const revealing = useUiInteractionStore((state) => state.revealId === heading.id);
  React.useEffect(() => {
    if (!revealing) return;
    useSelectionStore.getState().setSelection([heading.id]);
    const frame = requestAnimationFrame(() => {
      rowRef.current?.scrollIntoView?.({ block: 'center' });
      useUiInteractionStore.getState().setRevealId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [revealing, heading.id]);

  React.useEffect(() => {
    if (!editing) setDraft(heading.title);
  }, [editing, heading.title]);

  React.useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  const commit = () => {
    const next = draft.trim();
    setEditing(false);
    if (next === heading.title) return;
    updateHeading.mutate(
      { id: heading.id, data: { title: next } },
      {
        onError: () => {
          setDraft(heading.title);
          toast.error(t('common:saveFailed'));
        },
      },
    );
  };

  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t('heading:actions')}
      className="h-7 w-7 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 max-md:h-11 max-md:w-11 max-md:opacity-100"
    >
      <MoreHorizontal className="h-4 w-4" />
    </Button>
  );
  const moveTo = (target: { projectId?: string; areaId?: string }) => {
    setMovePickerOpen(false);
    moveHeading.mutate(
      { id: heading.id, targetProjectId: target.projectId, targetAreaId: target.areaId },
      { onError: () => toast.error(t('heading:moveFailed')) },
    );
  };
  const movePicker = (
    <HeadingMovePicker
      currentProjectId={heading.projectId}
      currentAreaId={heading.areaId}
      areaOnly={hasProjects}
      onSelect={moveTo}
    />
  );

  const items: MenuItem[] = [
    {
      icon: FolderTree,
      label: t('heading:move'),
      disabled: moveHeading.isPending,
      onSelect: () => {
        setMenuOpen(false);
        setMovePickerOpen(true);
      },
    },
    // 含未删项目时不可转为项目（项目不能嵌套，See ADR 2026-12-15-area-heading-projects）。
    ...(!hasProjects
      ? [
          {
            icon: FolderInput,
            label: t('heading:convertToProject'),
            disabled: convertHeading.isPending,
            onSelect: () => {
              setMenuOpen(false);
              setConvertOpen(true);
            },
          },
        ]
      : []),
    archived
      ? {
          icon: RotateCcw,
          label: t('heading:unarchive'),
          disabled: unarchiveHeading.isPending,
          onSelect: () => {
            setMenuOpen(false);
            unarchiveHeading.mutate(heading.id, {
              onError: () => toast.error(t('heading:unarchiveFailed')),
            });
          },
        }
      : {
          icon: Archive,
          label: t('heading:archive'),
          disabled: archiveHeading.isPending,
          onSelect: () => {
            setMenuOpen(false);
            if (hasActiveProjects) {
              setArchiveConfirmOpen(true);
              return;
            }
            archiveHeading.mutate(heading.id, {
              onError: () => toast.error(t('heading:archiveFailed')),
            });
          },
        },
    {
      icon: Trash2,
      label: t('heading:delete'),
      destructive: true,
      onSelect: () => {
        setMenuOpen(false);
        setConfirmOpen(true);
      },
    },
  ];

  return (
    <>
      <div
        ref={rowRef}
        aria-selected={selected || undefined}
        data-selection-row={heading.id}
        tabIndex={selected ? 0 : -1}
        className={cn(
          'group relative flex items-center gap-1.5 rounded-md',
          variant === 'board'
            ? 'min-h-8 px-1 py-0.5'
            : [
                // Project Heading（Things 3）：蓝色小节标题 + 下方 1px 细线。
                // 细线用 ::after 独立绘制并左右内缩，不占用行的边框，选中背景才能保持四角圆角。
                'h-9 pt-1 max-md:h-11',
                "after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:h-px after:bg-border after:content-['']",
              ],
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40',
          selected && 'bg-selection after:opacity-0 focus-visible:ring-0',
        )}
      >
        {!archived && (
          <button
            type="button"
            aria-label={t('heading:drag')}
            className="cursor-grab rounded p-1 text-muted-foreground/60 opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100 active:cursor-grabbing"
            {...dragHandleProps}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            aria-label={t('heading:placeholder')}
            placeholder={t('heading:placeholder')}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commit();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setDraft(heading.title);
                setEditing(false);
              }
            }}
            className={cn(
              'min-w-0 flex-1 border-0 bg-transparent text-section outline-none placeholder:text-muted-foreground',
              variant === 'board' ? 'font-semibold text-foreground' : 'font-bold text-primary',
            )}
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className={cn(
              'min-w-0 flex-1 truncate text-left text-section',
              variant === 'board' ? 'font-semibold text-foreground' : 'font-bold text-primary',
            )}
          >
            {heading.title || t('heading:placeholder')}
          </button>
        )}
        {isDesktop ? (
          // 与 ProjectContextMenu / AreaMoreMenu 一致使用非模态 Popover 承载菜单，避免
          // Radix DropdownMenu 的 MenuItem onPointerLeave 在退场动画期间抢焦点导致移动选择器闪退。
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent
              align="end"
              className="w-44 p-1"
              onCloseAutoFocus={(event) => {
                if (moveOpenRef.current) event.preventDefault();
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <MenuItems items={items} />
            </PopoverContent>
          </Popover>
        ) : (
          <ActionSheet open={menuOpen} onOpenChange={setMenuOpen}>
            <ActionSheetTrigger asChild>{trigger}</ActionSheetTrigger>
            <ActionSheetContent title={heading.title || t('heading:placeholder')}>
              <MenuItems items={items} sheet />
            </ActionSheetContent>
          </ActionSheet>
        )}
      </div>

      {isDesktop ? (
        <Popover open={moveOpen} onOpenChange={setMovePickerOpen}>
          <PopoverAnchor virtualRef={rowRef} />
          <PopoverContent align="end" onClick={(event) => event.stopPropagation()}>
            {movePicker}
          </PopoverContent>
        </Popover>
      ) : (
        <FieldPickerDialog
          label={t('heading:move')}
          open={moveOpen}
          onOpenChange={setMovePickerOpen}
        >
          {movePicker}
        </FieldPickerDialog>
      )}

      <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('heading:convertToProject')}</DialogTitle>
            <DialogDescription>{t('heading:convertConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConvertOpen(false)}>
              {t('common:cancel')}
            </Button>
            <Button
              type="button"
              disabled={convertHeading.isPending}
              onClick={() => {
                convertHeading.mutate(heading.id, {
                  onSuccess: () => setConvertOpen(false),
                  onError: () => toast.error(t('heading:convertFailed')),
                });
              }}
            >
              {t('heading:convertToProject')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={archiveConfirmOpen} onOpenChange={setArchiveConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('heading:archiveTitle')}</DialogTitle>
            <DialogDescription>{t('heading:archiveDescriptionWithProjects')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setArchiveConfirmOpen(false)}>
              {t('common:cancel')}
            </Button>
            <Button
              type="button"
              disabled={archiveHeading.isPending}
              onClick={() => {
                archiveHeading.mutate(heading.id, {
                  onSuccess: () => setArchiveConfirmOpen(false),
                  onError: () => toast.error(t('heading:archiveFailed')),
                });
              }}
            >
              {t('heading:archive')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('heading:deleteTitle')}</DialogTitle>
            <DialogDescription>
              {hasProjects ? t('heading:deleteDescriptionWithProjects') : t('heading:deleteDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              {t('common:cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteHeading.isPending}
              onClick={() => {
                deleteHeading.mutate(heading.id, {
                  onSuccess: () => setConfirmOpen(false),
                  onError: () => toast.error(t('heading:deleteFailed')),
                });
              }}
            >
              {t('heading:delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
