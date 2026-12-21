import {
  extendSelectionTo,
  toggleRowSelection,
  useCalendarDay,
  useFeatureEnabled,
  useMultiSelectStore,
  useSelectionStore,
  parseCalendarDate,
  startOfTomorrow,
  useTaskQuery,
  useTaskSettlePreview,
  useUpdateTask,
  useUiInteractionStore,
} from '@taskora/api';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CalendarDays, ListChecks } from 'lucide-react';

import { activeBlockedByOf, isTaskBlocked, Start, type TaskResponseDto } from '@taskora/shared';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useSwipeToSelect } from '../../lib/useSwipeToSelect';
import { isAppleOS } from '../keyboard/keymap';
import { NewInTodayDot } from './NewInTodayDot';
import { TaskCheckbox } from './TaskCheckbox';
import { TaskContextMenu } from './TaskContextMenu';
import { TaskDateBadge, type ScheduledBadgeMode } from './TaskDateBadge';
import { TaskDueDateBadge } from './TaskDueDateBadge';
import { TaskTodayBadge } from './TaskTodayBadge';
import { TaskNotesBadge } from './TaskNotesBadge';
import { TaskReminderBadge } from './TaskReminderBadge';
import { TaskRepeatBadge } from './TaskRepeatBadge';
import { TaskSubtasksBadge } from './TaskSubtasksBadge';
import { TaskAttachmentsBadge } from './TaskAttachmentsBadge';
import { TaskTagCapsules } from './TaskTagCapsules';
import { TaskRowExpanded } from './TaskRowExpanded';
import { TaskPlacement } from './TaskPlacement';
import { useCompletionRhythm } from './useCompletionRhythm';
import { MultiSelectEnabledContext } from './multiSelectContext';

/** 展开 / 收起详情的时长，与 tokens.css 的 --dur-expand 一致。 */
const EXPAND_MS = 200;
import type { SelectionState } from '@taskora/api';

/** 多选点击：⌘（Apple 系）/ Ctrl（其他）切换单行，⇧ 选中连续范围。 */
function multiSelectClickOf(e: React.MouseEvent): 'toggle' | 'range' | null {
  if (e.shiftKey) return 'range';
  if (isAppleOS() ? e.metaKey : e.ctrlKey) return 'toggle';
  return null;
}

interface Props {
  task: TaskResponseDto;
  projectTitle?: string;
  areaTitle?: string;
  /** 分组视图已表达归属，不显示展开卡片外侧的归属入口。 */
  hidePlacement?: boolean;
  selectionState?: SelectionState;
  onToggleComplete: () => void;
  onRowClick?: () => void;
  showScheduledBadge?: ScheduledBadgeMode;
  /** Logbook 专用：标题区后注入的了却日期徽标 */
  settledDateBadge?: React.ReactNode;
  /** Logbook 场景：已了结标题保留删除线但不置灰（正常前景色）。 */
  plainSettledTitle?: boolean;
  /** New in Today 新到条目：行首左侧黄点。 */
  newInToday?: boolean;
  /**
   * 展示形态：默认 list 行；board 为看板静音白卡（两层自适应结构、禁用左右滑手势、
   * 展开态窄列紧凑编排，See ADR 2026-12-14-project-board-surface-contract）。
   */
  variant?: 'list' | 'board';
}

/**
 * memo：拖拽换位时列表整体重渲染，未变的行要跳过（手机上这是掉帧的主因）。
 * 依赖调用方传稳定的回调，见 lib/useStableCallback.ts。
 */
export const TaskItem = React.memo(function TaskItem({
  task,
  projectTitle,
  areaTitle,
  hidePlacement = false,
  selectionState = 'idle',
  onToggleComplete,
  onRowClick,
  showScheduledBadge = true,
  settledDateBadge,
  plainSettledTitle = false,
  newInToday = false,
  variant = 'list',
}: Props) {
  const board = variant === 'board';
  useCalendarDay();
  const { t } = useTranslation();
  const expanded = selectionState === 'expanded';
  // 详情区的挂载与开合分离：展开时先以 0fr 挂载、下一帧过渡到 1fr；收起时先过渡
  // 到 0fr，结束后再卸载。展开与收起共用 EXPAND_MS 与同一缓动曲线。
  const [detailsMounted, setDetailsMounted] = React.useState(expanded);
  const [detailsOpen, setDetailsOpen] = React.useState(expanded);
  // Collapsed rows read fields and child counts from the list DTO to avoid N+1 detail queries.
  // See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
  const detailActive = expanded || detailsMounted;
  const { data: liveTask } = useTaskQuery(task.id, { enabled: detailActive });
  const current = detailActive ? (liveTask ?? task) : task;
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const blocked = depsEnabled && isTaskBlocked(current);
  const completed = current.status === 'COMPLETED';
  const cancelled = current.status === 'CANCELLED';
  // 已了结（完成或取消）：标题置灰弱化；取消另加删除线（ADR 2026-09-19-task-terminal-state-settled-at）。
  // Logbook 场景（plainSettledTitle）例外：不置灰，仅取消态保留删除线。
  const settled = completed || cancelled;
  const activeBlockers = blocked && !settled ? activeBlockedByOf(current) : [];
  const lockedReason =
    activeBlockers.length === 1
      ? t('task:blockedLockHintSingle', {
          title: activeBlockers[0].title || t('task:newTaskPlaceholder'),
        })
      : activeBlockers.length > 1
        ? t('task:blockedLockHintMultiple', {
            title: activeBlockers[0].title || t('task:newTaskPlaceholder'),
            count: activeBlockers.length,
            otherCount: activeBlockers.length - 1,
          })
        : undefined;
  React.useEffect(() => {
    if (expanded) {
      setDetailsMounted(true);
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setDetailsOpen(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setDetailsOpen(false);
    const id = window.setTimeout(() => setDetailsMounted(false), EXPAND_MS);
    return () => window.clearTimeout(id);
  }, [expanded]);
  // When ≤ 今天（含计划日期已过的任务）视为「今天」语义：非语境视图显示黄星（参考
  // Things 3 的 Anytime 黄星），语境视图（Today/Upcoming）由列表本身
  // 表达语境、行上不再标记。When 永不逾期，红色只属于 Deadline。
  const scheduledOnOrBeforeToday = current.scheduledDate
    ? parseCalendarDate(current.scheduledDate) < startOfTomorrow()
    : false;

  const updateTask = useUpdateTask();
  const [title, setTitle] = React.useState(current.title);
  const titleInputRef = React.useRef<HTMLInputElement>(null);
  const rowRef = React.useRef<HTMLDivElement>(null);

  // 触控多选（对齐 Things 3 iPhone）：左滑进入多选模式并勾选本行；模式中
  // 点击行 = 切换勾选，不展开、不勾完成。
  const multiSelectEnabled = React.useContext(MultiSelectEnabledContext);
  const selectMode = useMultiSelectStore((s) => multiSelectEnabled && s.active);
  const multiSelected = useMultiSelectStore(
    (s) => multiSelectEnabled && s.active && s.ids.includes(task.id),
  );
  const swipe = useSwipeToSelect(
    () => {
      const multiSelect = useMultiSelectStore.getState();
      if (!multiSelect.active) {
        // 进入模式前收起展开行、清掉键盘 Selection，两套状态不并存。
        useUiInteractionStore.getState().setExpandedId(null);
        useSelectionStore.getState().clearSelection();
      }
      multiSelect.enter(task.id);
    },
    {
      // 看板态关闭行级左右滑手势，把水平手势留给横向切列（See ADR 2026-12-14-project-board-view）。
      enabled: !board && multiSelectEnabled && !expanded,
      // 右滑弹出计划卡片（对齐 Things 3 iPhone 的右滑 When）；多选模式中、
      // 展开态、看板态与 Trash 中的行不响应。
      onSwipeRight:
        board || expanded || selectMode || current.trashedAt != null
          ? undefined
          : () => useUiInteractionStore.getState().setSwipeWhenTaskId(task.id),
    },
  );

  // Keep local title in sync with the server value when it changes externally.
  React.useEffect(() => {
    setTitle(current.title);
  }, [current.title]);

  // Reveal Task（点通知定位任务）：目标行展开挂载后滚到视野中央，一次性。
  const revealing = useUiInteractionStore((s) => expanded && s.revealId === task.id);
  React.useEffect(() => {
    if (!revealing) return;
    const id = requestAnimationFrame(() => {
      rowRef.current?.scrollIntoView?.({ block: 'center' });
      useUiInteractionStore.getState().setRevealId(null);
    });
    return () => cancelAnimationFrame(id);
  }, [revealing]);

  // 展开动画结束后把整张卡片滚入视野（靠近底部的任务展开后会被底部悬浮工具栏 /
  // 视口底边挡住）；键盘弹出导致滚动区变矮时再滚一次。scroll-margin 给悬浮栏
  // 留位置。Reveal Task 有自己的居中滚动，不抢。
  const cardRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!expanded) return;
    const card = cardRef.current;
    if (!card) return;
    const reveal = () => {
      if (useUiInteractionStore.getState().revealId === task.id) return;
      card.scrollIntoView?.({ block: 'nearest' });
    };
    const timer = window.setTimeout(reveal, EXPAND_MS + 20);
    const scroller = card.closest('main');
    let lastHeight = scroller?.clientHeight ?? 0;
    const observer =
      scroller && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const height = scroller.clientHeight;
            if (height < lastHeight) reveal();
            lastHeight = height;
          })
        : null;
    if (scroller) observer?.observe(scroller);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [expanded, task.id]);

  // Auto-focus title on expand (caret at end, no full selection).
  React.useEffect(() => {
    if (!expanded) return;
    const el = titleInputRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
    return () => cancelAnimationFrame(id);
  }, [expanded]);

  const commitTitle = () => {
    const trimmed = title.trim();
    if (trimmed && trimmed !== current.title) {
      updateTask.mutate(
        { id: task.id, data: { title: trimmed } },
        {
          onError: () => toast.error(t('common:saveFailed')),
        },
      );
    } else {
      setTitle(current.title);
    }
  };

  const settlePreview = useTaskSettlePreview();
  const guardedToggleComplete = React.useCallback(() => {
    if (blocked && !settled) return;
    onToggleComplete();
  }, [blocked, settled, onToggleComplete]);
  const {
    pendingComplete,
    exiting,
    toggle: handleToggle,
  } = useCompletionRhythm(settled, guardedToggleComplete, {
    show: () => settlePreview.show(task.id),
    clear: () => settlePreview.clear(task.id),
  });

  const tag = projectTitle ?? areaTitle;
  const hasFutureScheduledDate = Boolean(current.scheduledDate) && !scheduledOnOrBeforeToday;
  const hasBoardMeta =
    board &&
    !expanded &&
    ((!settled &&
      ((showScheduledBadge === true && scheduledOnOrBeforeToday) ||
        (Boolean(showScheduledBadge) && hasFutureScheduledDate) ||
        Boolean(current.repeatRule))) ||
      Boolean(current.dueDate) ||
      Boolean(current.notes?.trim()) ||
      (current.subtaskCount ?? current.subtasks?.length ?? 0) > 0 ||
      (current.attachmentCount ?? current.attachments?.length ?? 0) > 0 ||
      Boolean(current.reminderTime) ||
      (current.tags?.length ?? 0) > 0);

  return (
    <div
      data-task-item
      data-task-variant={variant}
      data-blocked={blocked ? 'true' : undefined}
      aria-selected={
        selectionState === 'selected' || selectionState === 'expanded' ? true : undefined
      }
      className={cn(
        // 完成收起：grid-template-rows 1fr → 0fr + 淡出（useCompletionRhythm）。
        // 展开外边距用 expand；完成收起用 base（与 COMPLETE_EXIT_MS 一致）。
        // 底色不过渡：选中高亮即时出现（同侧边栏 hover-instant）。
        'group grid rounded-md transition-[grid-template-rows,opacity,margin] ease-expand',
        exiting ? 'duration-base' : 'duration-expand',
        exiting ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]',
        !board && selectionState === 'selected' && 'bg-selection',
        // 外层包含卡片与外侧归属入口，一起推开相邻行；背景/阴影只属于内层卡片。
        expanded && (board ? 'my-1.5' : 'my-3'),
      )}
      onKeyDown={(e) => {
        if (!expanded || e.key !== 'Escape' || !onRowClick) return;
        const target = e.target as HTMLElement;
        if (
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable
        ) {
          e.preventDefault();
          // 收起前先把焦点还给行本身，避免输入框卸载后焦点落到 body。
          rowRef.current?.focus();
          onRowClick();
        }
      }}
    >
      <div className={cn('flex min-h-0 flex-col', exiting && 'overflow-hidden')}>
        <div
          ref={cardRef}
          data-task-card
          className={cn(
            'min-w-0 rounded-md transition-shadow duration-expand ease-expand',
            // 手机端底部悬浮工具栏（bottom 2.75rem + 高 3.5rem）之上再留一点空隙。
            'scroll-mt-3 scroll-mb-3 max-md:scroll-mb-[calc(7rem+var(--safe-area-bottom))]',
            board &&
              !expanded &&
              'border border-border/60 bg-card hover:border-border',
            board && selectionState === 'selected' && 'border-primary/30 bg-selection',
            expanded && 'rounded-[10px] border border-transparent bg-card shadow-row-lift',
          )}
        >
          <TaskContextMenu
            task={task}
            current={current}
            variant={current.trashedAt != null ? 'trash' : 'default'}
          >
            <div
              className="relative"
              {...swipe.handlers}
              onClickCapture={(e) => {
                swipe.handlers.onClickCapture(e);
                if (e.isPropagationStopped() || !selectMode) return;
                // 多选模式：整行（含复选框）点击只切换勾选。
                e.preventDefault();
                e.stopPropagation();
                useMultiSelectStore.getState().toggle(task.id);
              }}
            >
              {/* 右滑露出的计划指示：宽度跟随位移，越过阈值后高亮。 */}
              {swipe.offset > 0 && (
                <div
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 left-0 flex items-center justify-center overflow-hidden transition-colors',
                    swipe.armed ? 'text-primary' : 'text-muted-foreground',
                  )}
                  style={{ width: swipe.offset }}
                >
                  <CalendarDays className="h-5 w-5 shrink-0" />
                </div>
              )}
              {/* 左滑露出的多选指示：宽度跟随位移，越过阈值后高亮。 */}
              {swipe.offset < 0 && (
                <div
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 right-0 flex items-center justify-center overflow-hidden transition-colors',
                    swipe.armed ? 'text-primary' : 'text-muted-foreground',
                  )}
                  style={{ width: -swipe.offset }}
                >
                  <ListChecks className="h-5 w-5 shrink-0" />
                </div>
              )}
              <div
                ref={rowRef}
                data-selection-row={task.id}
                tabIndex={onRowClick ? (selectionState !== 'idle' ? 0 : -1) : undefined}
                className={cn(
                  board
                    ? 'relative flex min-w-0 flex-col rounded-md px-2.5 py-2 transition-colors'
                    : 'relative flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1 transition-colors',
                  // 无归属任务保持单行紧凑高度；有归属时由标题行 + 归属小字行
                  // 自然撑高（参考 Things 3 的两段式任务行）。
                  !board && (!tag || expanded) && 'h-8 max-md:h-11',
                  // 选中态已有 bg-accent 指示，抑制原生 outline；
                  // 仅聚焦但未选中（如 Tab 聚焦）时显示细 ring 保持键盘可访问性。
                  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40',
                  selectionState !== 'idle' && 'focus-visible:ring-0',
                  !board &&
                    !expanded &&
                    selectionState === 'idle' &&
                    !selectMode &&
                    'hover:bg-accent/60',
                  // 横向手势交给左滑 / 右滑，纵向仍由浏览器滚动列表；看板态保留自由横滚。
                  !board && 'touch-pan-y',
                  multiSelected && 'bg-selection',
                  swipe.offset === 0 && 'transition-[background-color,transform] duration-fast',
                )}
                style={
                  swipe.offset !== 0 ? { transform: `translateX(${swipe.offset}px)` } : undefined
                }
                onMouseDown={(e) => {
                  // ⇧+点击是范围多选，不让浏览器顺带框选文字。
                  if (onRowClick && !expanded && e.shiftKey) e.preventDefault();
                }}
                onClick={(e) => {
                  if (!onRowClick) return;
                  e.stopPropagation();
                  const multi = expanded ? null : multiSelectClickOf(e);
                  if (multi) {
                    // 键盘 Selection 的多选（对齐 Things 3 Mac）：只改选中，不展开。
                    useUiInteractionStore.getState().setExpandedId(null);
                    if (multi === 'range') extendSelectionTo(task.id);
                    else toggleRowSelection(task.id);
                    return;
                  }
                  onRowClick();
                }}
                role={onRowClick ? 'button' : undefined}
              >
                {board ? (
                  <>
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                        <TaskCheckbox
                          checked={completed || pendingComplete}
                          cancelled={cancelled}
                          locked={blocked}
                          lockedReason={lockedReason}
                          someday={task.start === Start.SOMEDAY}
                          onToggle={handleToggle}
                        />
                      </span>
                      {expanded ? (
                        <Input
                          ref={titleInputRef}
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          onBlur={commitTitle}
                          placeholder={t('task:newTaskPlaceholder')}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.stopPropagation();
                              e.preventDefault();
                              e.currentTarget.blur();
                              rowRef.current?.focus();
                              onRowClick?.();
                            } else if (e.key === ' ') {
                              e.stopPropagation();
                            } else if (e.key === 'Escape') {
                              setTitle(current.title);
                              e.currentTarget.blur();
                            }
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className={cn(
                            'h-auto min-w-0 flex-1 border-0 bg-transparent px-0 py-0 text-body font-normal shadow-none focus-visible:ring-0 focus-visible:ring-offset-0',
                            settled &&
                              (plainSettledTitle
                                ? cancelled
                                  ? 'text-foreground line-through'
                                  : 'text-foreground'
                                : cancelled
                                  ? 'text-muted-foreground line-through'
                                  : 'text-muted-foreground'),
                          )}
                        />
                      ) : (
                        <span
                          className={cn(
                            'line-clamp-2 min-w-0 flex-1 break-words text-left text-body leading-5 transition-colors',
                            settled
                              ? plainSettledTitle
                                ? cancelled
                                  ? 'text-foreground line-through'
                                  : 'text-foreground'
                                : cancelled
                                  ? 'text-muted-foreground line-through'
                                  : 'text-muted-foreground'
                              : blocked
                                ? 'text-muted-foreground'
                                : current.title
                                  ? 'text-foreground'
                                  : 'text-muted-foreground',
                          )}
                        >
                          {current.title || t('task:newTaskPlaceholder')}
                        </span>
                      )}
                    </div>
                    {hasBoardMeta && (
                      <div
                        data-board-meta=""
                        className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-7 text-meta"
                      >
                        {!settled && showScheduledBadge === true && scheduledOnOrBeforeToday && (
                          <TaskTodayBadge className="shrink-0" />
                        )}
                        {!settled && showScheduledBadge && (
                          <TaskDateBadge
                            scheduledDate={current.scheduledDate}
                            className="shrink-0"
                          />
                        )}
                        {!settled && (
                          <TaskRepeatBadge repeatRule={current.repeatRule} className="shrink-0" />
                        )}
                        <TaskDueDateBadge dueDate={current.dueDate} className="shrink-0" />
                        <TaskSubtasksBadge
                          subtasks={current.subtasks}
                          count={current.subtaskCount}
                          className="shrink-0"
                        />
                        <TaskNotesBadge notes={current.notes} className="shrink-0" />
                        <TaskAttachmentsBadge
                          attachments={current.attachments}
                          count={current.attachmentCount}
                          className="shrink-0"
                        />
                        <TaskReminderBadge
                          reminderTime={current.reminderTime}
                          className="shrink-0"
                        />
                        <TaskTagCapsules tags={current.tags} />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {newInToday && !expanded && !settled && <NewInTodayDot />}
                    {/* 复选框放入 20px 固定槽位，与项目行/组头的进度环（20px）同宽，
            保证混合列表中任务与项目的标题起始位置对齐。 */}
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <TaskCheckbox
                        checked={completed || pendingComplete}
                        cancelled={cancelled}
                        locked={blocked}
                        lockedReason={lockedReason}
                        someday={task.start === Start.SOMEDAY}
                        onToggle={handleToggle}
                      />
                    </span>

                    {/* 行首日期标记 + 重复图标:参考 Things 3 的 [chip][↻] 标题 结构。
            ≤ 今天 → 黄星；未来日期 → 灰色短日期 chip（两者互斥）。
            已了结任务（Logbook）不适用：行首改显示了结时间。
            展开时这些信息改由卡片底栏的字段 chip 呈现，行内不重复。 */}
                    {expanded ? null : settled ? (
                      settledDateBadge
                    ) : (
                      <>
                        {showScheduledBadge === true && scheduledOnOrBeforeToday && (
                          <TaskTodayBadge className="shrink-0" />
                        )}
                        {showScheduledBadge && (
                          <TaskDateBadge
                            scheduledDate={current.scheduledDate}
                            className="shrink-0"
                          />
                        )}
                        <TaskRepeatBadge repeatRule={current.repeatRule} className="shrink-0" />
                      </>
                    )}

                    {/* 标题区：备注/子任务徽标紧贴标题文本（参考 Things 3），
            而非被 flex-1 的标题推到行尾。有归属时归属小字在标题下方
            自成一行（参考 Things 3），行高随之增加。 */}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {expanded ? (
                          <Input
                            ref={titleInputRef}
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            onBlur={commitTitle}
                            placeholder={t('task:newTaskPlaceholder')}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.stopPropagation();
                                e.preventDefault();
                                // Enter（含 ⌘Enter/Ctrl+Enter）：先 blur 触发提交，再收起，
                                // 避免出现「退出编辑」与「收起」拆成两次按键的中间态。
                                e.currentTarget.blur();
                                rowRef.current?.focus();
                                onRowClick?.();
                              } else if (e.key === ' ') {
                                e.stopPropagation();
                              } else if (e.key === 'Escape') {
                                setTitle(current.title);
                                e.currentTarget.blur();
                              }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className={cn(
                              'min-w-0 flex-1 border-0 bg-transparent px-0 text-body font-normal shadow-none focus-visible:ring-0 focus-visible:ring-offset-0',
                              settled &&
                                (plainSettledTitle
                                  ? cancelled
                                    ? 'text-foreground line-through'
                                    : 'text-foreground'
                                  : cancelled
                                    ? 'text-muted-foreground line-through'
                                    : 'text-muted-foreground'),
                            )}
                          />
                        ) : (
                          <span
                            className={cn(
                              'truncate text-left text-body transition-colors',
                              settled
                                ? plainSettledTitle
                                  ? cancelled
                                    ? 'text-foreground line-through'
                                    : 'text-foreground'
                                  : cancelled
                                    ? 'text-muted-foreground line-through'
                                    : 'text-muted-foreground'
                                : blocked
                                  ? 'text-muted-foreground'
                                  : current.title
                                    ? 'text-foreground'
                                    : 'text-muted-foreground',
                            )}
                          >
                            {current.title || t('task:newTaskPlaceholder')}
                          </span>
                        )}
                        {/* 备注/子任务徽标：有备注、有子任务的任务一眼可见。展开时备注编辑器
                与子任务列表已直接可见，行内不再重复这两个徽标。 */}
                        {!expanded && (
                          <>
                            <TaskNotesBadge notes={current.notes} className="shrink-0" />
                            <TaskSubtasksBadge
                              subtasks={current.subtasks}
                              count={current.subtaskCount}
                              className="shrink-0"
                            />
                            <TaskAttachmentsBadge
                              attachments={current.attachments}
                              count={current.attachmentCount}
                              className="shrink-0"
                            />
                          </>
                        )}
                      </div>
                      {/* 归属上下文：标题下方一行灰色小字，只显示直接父级一层
              （projectTitle 优先，否则 areaTitle），参考 Things 3。
              移动端同样显示；分组视图内由组头承担归属、不传入。 */}
                      {!expanded && tag && (
                        <span className="truncate text-meta text-muted-foreground">{tag}</span>
                      )}
                    </div>

                    <div
                      data-row-trailing=""
                      className={cn('flex min-w-0 shrink items-center gap-2', expanded && 'hidden')}
                    >
                      <TaskTagCapsules tags={current.tags} />
                      {/* 提醒徽标不受 showScheduledBadge 限制：Today/Scheduled 等视图
              不展示日期徽标时仍能看到提醒时刻（reminders spec）。 */}
                      <TaskReminderBadge reminderTime={current.reminderTime} className="shrink-0" />
                      {/* 截止徽标在行尾右对齐（参考 Things 3 的旗帜 + 日期）。 */}
                      <TaskDueDateBadge dueDate={current.dueDate} className="shrink-0" />
                    </div>
                  </>
                )}
              </div>
            </div>
          </TaskContextMenu>

          <div
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-expand ease-expand',
              detailsOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="min-h-0 overflow-hidden">
              {detailsMounted && <TaskRowExpanded task={task} current={current} compact={board} />}
            </div>
          </div>
        </div>

        {detailsMounted && !hidePlacement && (current.projectId || current.areaId) && (
          <div
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-expand ease-expand',
              detailsOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="flex min-h-0 min-w-0 overflow-hidden px-2">
              <TaskPlacement current={current} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
