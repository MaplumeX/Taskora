import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useMatch, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Archive,
  ArrowRight,
  Check,
  Circle,
  CircleSlash,
  Copy,
  CalendarClock,
  CalendarDays,
  FolderTree,
  Link2,
  Repeat,
  Tag,
  FolderInput,
  Trash2,
  RotateCcw,
  SkipForward,
  CalendarPlus,
} from 'lucide-react';

import { isTaskBlocked, type TaskResponseDto, type UpdateTaskDto } from '@taskora/shared';

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { MenuRow } from '@/components/common/MenuRow';
import { useConvertGuard } from './useConvertGuard';
import { isTouchContextMenu } from '../../lib/useLongPress';
import {
  contextMenuTargets,
  flattenSelectionRows,
  getClientKind,
  useCancelTask,
  useChainTasks,
  useCompleteTask,
  useConvertTaskToProject,
  useCreateSuccessorTask,
  useDeleteTask,
  useFeatureEnabled,
  useRestoreTask,
  useSelectionStore,
  useUiInteractionStore,
  useUncancelTask,
  useUncompleteTask,
  useUpdateTask,
} from '@taskora/api';
import { ScheduledDateField } from './fields/ScheduledDateField';
import { DueDateField } from './fields/DueDateField';
import { RepeatRuleField } from './fields/RepeatRuleField';
import { MultiTagsField, TagsField } from './fields/TagsField';
import { MovePicker } from './fields/MovePicker';
import { useNextCopy } from './useNextCopy';
import { useSkipOccurrence } from './useSkipOccurrence';
import { useDuplicate } from './useDuplicate';
import { useLogCompleted } from './useLogCompleted';
import { navigateOrOpenWindow } from '../../lib/newWindow';

interface Props {
  task: TaskResponseDto;
  current: TaskResponseDto;
  children: React.ReactNode;
  variant?: 'default' | 'trash';
}

type PickerKind = 'scheduled' | 'repeat' | 'due' | 'tags' | 'move' | null;

/** 各列表经 useSelectionScope 登记的行（完成 / 取消态、自身 Tag），与键盘批量动作同源。 */
function selectionRowsById() {
  return new Map(flattenSelectionRows(useSelectionStore.getState()).map((row) => [row.id, row]));
}

/** 整组是否全部已完成 / 全部已取消。 */
function statusOfGroup(ids: string[]) {
  const rows = selectionRowsById();
  return {
    completed: ids.every((id) => rows.get(id)?.completed),
    cancelled: ids.every((id) => rows.get(id)?.cancelled),
  };
}

/**
 * 在项目 / 区域中显示（Things 的 Show in Project）：已在所属页或无归属时不
 * 显示；按住 ⌥ / Alt 点击在新窗口打开。只随打开的菜单挂载（行本身不依赖 Router）。
 */
function ShowInParentRow({ current, onClose }: { current: TaskResponseDto; onClose: () => void }) {
  const { t } = useTranslation('task');
  const navigate = useNavigate();
  const projectMatch = useMatch('/projects/:id');
  const areaMatch = useMatch('/areas/:id');
  const route = current.projectId
    ? projectMatch?.params.id === current.projectId
      ? null
      : `/projects/${current.projectId}`
    : current.areaId && areaMatch?.params.id !== current.areaId
      ? `/areas/${current.areaId}`
      : null;
  if (!route) return null;
  return (
    <MenuRow
      icon={ArrowRight}
      onClick={(event) => {
        onClose();
        navigateOrOpenWindow(navigate, route, event);
      }}
    >
      {t(current.projectId ? 'showInProject' : 'showInArea')}
    </MenuRow>
  );
}

export function TaskContextMenu({ task, current, children, variant = 'default' }: Props) {
  const { t } = useTranslation('task');
  const { t: tc } = useTranslation('common');

  const updateTask = useUpdateTask();
  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const cancelTask = useCancelTask();
  const uncancelTask = useUncancelTask();
  const deleteTask = useDeleteTask();
  const restoreTask = useRestoreTask();
  const convertToProjectTask = useConvertTaskToProject();
  const chainTasks = useChainTasks();
  const createSuccessor = useCreateSuccessorTask();
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const convertGuard = useConvertGuard();
  const duplicate = useDuplicate();
  const logCompleted = useLogCompleted();

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [activePicker, setActivePicker] = React.useState<PickerKind>(null);
  // 右键在多选之中时作用于整组（打开菜单时取快照），否则为 null、只作用于本行。
  const [group, setGroup] = React.useState<string[] | null>(null);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const firstItemRef = React.useRef<HTMLButtonElement>(null);
  const virtualAnchorRef = React.useRef<{ getBoundingClientRect: () => ClientRect } | null>(null);

  // 整组：全部已完成 / 已取消时为撤销，否则只作用于尚未完成 / 取消的项（同触控多选工具栏）。
  const groupStatus = group ? statusOfGroup(group) : null;
  const completed = groupStatus ? groupStatus.completed : current.status === 'COMPLETED';
  const cancelled = groupStatus ? groupStatus.cancelled : current.status === 'CANCELLED';
  const isDate = current.scheduledDate != null;

  // 跳过本次：链已到头（until）时禁用。
  const skipOccurrence = useSkipOccurrence(current, menuOpen);
  const canOfferSkip = !group && variant === 'default' && skipOccurrence.available;
  const nextCopy = useNextCopy(current, 'task', menuOpen);
  const canOfferNextCopy = !group && variant === 'default' && nextCopy.available;

  const targets = group ?? [task.id];
  // 整组时字段卡片不预选任何值（各任务取值不一）。
  const fieldCurrent = group ? {} : current;
  const onError = () => toast.error(tc('saveFailed'));

  const patch = (data: UpdateTaskDto) => {
    for (const id of targets) updateTask.mutate({ id, data }, { onError });
  };

  const closeMenu = () => setMenuOpen(false);

  const isTargetBlocked = (id: string, rows: ReturnType<typeof selectionRowsById>) => {
    if (!depsEnabled) return false;
    if (!group) return isTaskBlocked(current);
    const row = rows.get(id);
    if (row?.item) return isTaskBlocked(row.item);
    return id === task.id ? isTaskBlocked(current) : false;
  };

  const rowsSnapshot = menuOpen ? selectionRowsById() : null;
  const completeDisabled =
    !completed &&
    depsEnabled &&
    (group
      ? targets.every(
          (id) => rowsSnapshot?.get(id)?.completed || isTargetBlocked(id, rowsSnapshot ?? new Map()),
        )
      : isTaskBlocked(current));

  const handleToggleComplete = () => {
    closeMenu();
    const rows = selectionRowsById();
    for (const id of targets) {
      if (completed) uncompleteTask.mutate(id, { onError });
      else if ((!group || !rows.get(id)?.completed) && !isTargetBlocked(id, rows)) {
        completeTask.mutate(id, { onError });
      }
    }
  };

  // 取消与完成对称：终态可直接改写（ADR 2026-09-19-task-terminal-state-settled-at），随当前状态切换文案。
  const handleToggleCancel = () => {
    closeMenu();
    const rows = selectionRowsById();
    for (const id of targets) {
      if (cancelled) uncancelTask.mutate(id, { onError });
      else if (!group || !rows.get(id)?.cancelled) cancelTask.mutate(id, { onError });
    }
  };

  const handleSkip = () => {
    closeMenu();
    skipOccurrence.skip();
  };

  const handleNextCopy = () => {
    closeMenu();
    nextCopy.create();
  };

  const handleDelete = () => {
    closeMenu();
    for (const id of targets) {
      deleteTask.mutate(id, { onError: () => toast.error(t('deleteFailed')) });
    }
    if (group) useSelectionStore.getState().clearSelection();
  };

  const handleRestore = () => {
    closeMenu();
    for (const id of targets) {
      restoreTask.mutate(id, { onError: () => toast.error(tc('restoreFailed')) });
    }
    if (group) useSelectionStore.getState().clearSelection();
  };

  // 已了结的副本是未完成的，会落回原列表：不改选中。
  const handleDuplicate = () => {
    closeMenu();
    void duplicate(
      targets.map((id) => ({ id, kind: 'task' as const })),
      { selectCopies: !completed && !cancelled },
    );
  };

  const handleConvertToProject = () => {
    closeMenu();
    void convertGuard.guard(task.id, () =>
      convertToProjectTask.mutate(task.id, {
        onError: () => toast.error(t('convertFailed')),
      }),
    );
  };

  const handleCreateSuccessor = () => {
    closeMenu();
    createSuccessor.mutate(
      { source: current, title: '' },
      {
        onSuccess: (created) => {
          const ui = useUiInteractionStore.getState();
          ui.setExpandedId(created.id);
          ui.setPendingAutoEditId(created.id);
          useSelectionStore.getState().setSelection([created.id]);
        },
        onError,
      },
    );
  };

  const handleChainTasks = () => {
    closeMenu();
    if (!group || group.length < 2) return;
    // 按当前列表视觉顺序串联，而非点击先后。
    const orderedIds = flattenSelectionRows(useSelectionStore.getState())
      .map((row) => row.id)
      .filter((id) => group.includes(id));
    const sequence = orderedIds.length >= 2 ? orderedIds : group;
    chainTasks.mutate(
      sequence.map((id) => ({ id })),
      {
        onSuccess: (count) => {
          toast.success(
            count > 0 ? t('chainTasksDone', { count }) : t('chainTasksAlreadyLinked'),
          );
        },
        onError: (err) => {
          const msg = err instanceof Error ? err.message : '';
          toast.error(/cycle/i.test(msg) ? t('dependencyCycleError') : tc('saveFailed'));
        },
      },
    );
  };

  const openPicker = (kind: PickerKind) => {
    closeMenu();
    setActivePicker(kind);
  };

  /** 以坐标为锚点打开主菜单。 */
  const openMenuAt = (x: number, y: number) => {
    virtualAnchorRef.current = {
      getBoundingClientRect: () =>
        ({
          width: 0,
          height: 0,
          x,
          y,
          top: y,
          right: x,
          bottom: y,
          left: x,
          toJSON: () => ({}),
        }) as ClientRect,
    };
    setActivePicker(null);
    setMenuOpen(true);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    // 触屏长按派发的 contextmenu 不开菜单：长按只负责拖动（对齐 Things 3），
    // 操作走左滑多选工具栏（Trash 行同样如此，工具栏提供「放回」）。
    if (isTouchContextMenu(e)) return;
    const ids = contextMenuTargets(task.id);
    setGroup(ids.length > 1 ? ids : null);
    openMenuAt(e.clientX, e.clientY);
  };

  // Auto-focus first menu item when opened.
  React.useEffect(() => {
    if (menuOpen) {
      const id = requestAnimationFrame(() => firstItemRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [menuOpen]);

  return (
    <div ref={containerRef} className="flex flex-col" onContextMenu={onContextMenu}>
      {children}

      {/* Main context menu (anchored to the right-click coordinates). */}
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverAnchor virtualRef={virtualAnchorRef} />
        <PopoverContent align="start" className="w-44 p-1" onClick={(e) => e.stopPropagation()}>
          {group && (
            <div className="px-2 pb-1 pt-0.5 text-xs text-muted-foreground">
              {t('multiSelectCount', { count: group.length })}
            </div>
          )}
          <MenuRow
            ref={firstItemRef}
            icon={completed ? Circle : Check}
            disabled={completeDisabled}
            title={completeDisabled ? t('blockedCannotComplete') : undefined}
            onClick={handleToggleComplete}
          >
            {completed ? t('markIncomplete') : t('markComplete')}
          </MenuRow>
          <MenuRow icon={CircleSlash} onClick={handleToggleCancel}>
            {cancelled ? t('markUncancelled') : t('markCancelled')}
          </MenuRow>
          {logCompleted.available && variant === 'default' && (
            <MenuRow
              icon={Archive}
              onClick={() => {
                closeMenu();
                logCompleted.run();
              }}
            >
              {t('logCompleted')}
            </MenuRow>
          )}
          <div className="-mx-1 my-1 h-px bg-muted" />
          <MenuRow icon={CalendarClock} onClick={() => openPicker('scheduled')}>
            {t('scheduledDate')}
          </MenuRow>
          <MenuRow icon={CalendarDays} onClick={() => openPicker('due')}>
            {t('dueDate')}
          </MenuRow>
          <MenuRow icon={Tag} onClick={() => openPicker('tags')}>
            {t('tags')}
          </MenuRow>
          {/* 移动：更改所在位置（Inbox / 区域 / 项目），见 MovePicker。 */}
          <MenuRow icon={FolderTree} onClick={() => openPicker('move')}>
            {t('move')}
          </MenuRow>
          {variant === 'default' && (
            <MenuRow icon={Copy} onClick={handleDuplicate}>
              {t('duplicate')}
            </MenuRow>
          )}
          {depsEnabled && variant === 'default' && !group && (
            <MenuRow icon={ArrowRight} onClick={handleCreateSuccessor}>
              {t('createSuccessor')}
            </MenuRow>
          )}
          {depsEnabled && variant === 'default' && group && group.length >= 2 && (
            <MenuRow icon={Link2} onClick={handleChainTasks}>
              {t('chainTasks')}
            </MenuRow>
          )}
          {/* 重复相关单独成组：规则入口仅 DATE 型任务（规则需要计划日期作锚点），
              跳过本次 / 下一份只作用于本次；多选时整组隐藏。 */}
          {!group && isDate && (
            <>
              <div className="-mx-1 my-1 h-px bg-muted" />
              <MenuRow icon={Repeat} onClick={() => openPicker('repeat')}>
                {t('repeat')}
              </MenuRow>
              {canOfferSkip && (
                <MenuRow
                  icon={SkipForward}
                  title={skipOccurrence.last ? t('skipOccurrenceEndHint') : undefined}
                  onClick={handleSkip}
                >
                  {t(skipOccurrence.last ? 'skipOccurrenceEnd' : 'skipOccurrence')}
                </MenuRow>
              )}
              {canOfferNextCopy && (
                <MenuRow icon={CalendarPlus} onClick={handleNextCopy}>
                  {t('task:nextCopy')}
                </MenuRow>
              )}
            </>
          )}
          {!group && variant === 'default' && (
            <>
              <div className="-mx-1 my-1 h-px bg-muted" />
              <ShowInParentRow current={current} onClose={closeMenu} />
              <MenuRow icon={FolderInput} onClick={handleConvertToProject}>
                {t('convertToProject')}
              </MenuRow>
            </>
          )}
          <div className="-mx-1 my-1 h-px bg-muted" />
          <MenuRow
            icon={variant === 'trash' ? RotateCcw : Trash2}
            destructive
            onClick={variant === 'trash' ? handleRestore : handleDelete}
          >
            {variant === 'trash' ? tc('putBack') : tc('delete')}
          </MenuRow>
        </PopoverContent>
      </Popover>

      {/* Picker popover (anchored to the row container). */}
      <Popover open={activePicker !== null} onOpenChange={(o) => !o && setActivePicker(null)}>
        <PopoverAnchor virtualRef={containerRef} />
        <PopoverContent align="start" onClick={(e) => e.stopPropagation()}>
          {activePicker === 'scheduled' && (
            <ScheduledDateField
              current={fieldCurrent}
              onPatch={patch}
              onClose={() => setActivePicker(null)}
              showReminder={!group && getClientKind() !== 'web'}
              allowRepeat={!group}
            />
          )}
          {activePicker === 'repeat' && <RepeatRuleField current={current} onPatch={patch} />}
          {activePicker === 'due' && (
            <DueDateField
              current={fieldCurrent}
              onPatch={patch}
              onClose={() => setActivePicker(null)}
            />
          )}
          {activePicker === 'tags' &&
            (group ? (
              <GroupTagsField ids={group} />
            ) : (
              <TagsField current={current} onPatch={patch} />
            ))}
          {activePicker === 'move' && (
            <MovePicker
              current={fieldCurrent}
              onSelect={(data) => {
                patch(data);
                setActivePicker(null);
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      {convertGuard.dialog}
    </div>
  );
}

/** 整组批量打标（三态）：各任务在自己原有的标签上增减；订阅登记行，打标后三态随之刷新。 */
function GroupTagsField({ ids }: { ids: string[] }) {
  const { t: tc } = useTranslation('common');
  const updateTask = useUpdateTask();
  useSelectionStore((s) => s.scopes);
  const rows = selectionRowsById();
  return (
    <MultiTagsField
      items={ids.map((id) => ({ id, tagIds: rows.get(id)?.tagIds ?? [] }))}
      onChanges={(changes) => {
        for (const { id, tagIds } of changes) {
          updateTask.mutate(
            { id, data: { tagIds } },
            { onError: () => toast.error(tc('saveFailed')) },
          );
        }
      }}
    />
  );
}
