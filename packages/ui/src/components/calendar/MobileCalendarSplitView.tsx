import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, EyeOff, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  addCalendarDaysLocal,
  buildMonthCells,
  buildWeekCells,
  buildWeekdayLabels,
  EMPTY_CALENDAR_DAY_BUCKET,
  isSameDay,
  startOfToday,
  toInputDateValue,
  useCreateTask,
  useMultiSelectStore,
  useSelectionStore,
  useUiInteractionStore,
  type CalendarDayBucket,
  type DayCalendarEvent,
  type RepeatPreview,
  type WeekStartsOn,
} from '@taskora/api';
import { Start } from '@taskora/shared';

import { useMobileBottomBarVisible } from '@/components/layout/mobileLayout';
import { TagFilterBar, type TagFilterBarProps } from '@/components/tags/TagFilterBar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CalendarDayCell } from './CalendarDayCell';
import { CalendarDayContent } from './CalendarDayContent';
import { CalendarMonthPicker } from './CalendarMonthPicker';

export interface MobileCalendarSplitViewProps {
  anchor: Date;
  /** 当前原地展开查看的日期；null 为整屏 6×7 文字月历总览。 */
  expandedDay: Date | null;
  periodLabel: string;
  locale: string;
  weekStartsOn: WeekStartsOn;
  bucketsByDate: Map<string, CalendarDayBucket>;
  previewsByDate: Map<string, RepeatPreview[]>;
  eventsByDate: Map<string, DayCalendarEvent[]>;
  depsEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  hideSettled: boolean;
  monthPickerOpen: boolean;
  tagFilterBar?: TagFilterBarProps | null;
  defaultTagIds?: string[];
  onMonthPickerOpenChange: (open: boolean) => void;
  onToggleHideSettled: () => void;
  onOpenDay: (date: Date, expandTaskId?: string) => void;
  onCollapseToMonth: () => void;
  onSelectMonth: (nextAnchor: Date) => void;
  onStepMonth: (direction: 1 | -1) => void;
  onStepWeek: (direction: 1 | -1) => void;
  onJumpToday: () => void;
}

const SWIPE_HORIZONTAL_PX = 48;
const SWIPE_VERTICAL_PX = 32;
/** 与 --dur-slow (320ms) 对齐：合拢动画结束后再卸载详情内容，防止收起瞬间内容闪空。 */
const ACCORDION_CLOSE_MS = 320;
/** 与 CalendarDayCell 窄屏尺寸常量一致：日期行 + 上下内边距 20px，色块行高+间距 15px。 */
const NARROW_CELL_METRICS = { headerPx: 20, chipPitchPx: 15 } as const;
const DEFAULT_NARROW_CAPACITY = 4;

// Constant-sum (6.0fr) grid-template-rows tracks so every state transition
// interpolates purely across `fr` units with zero overshoot or DOM remount.
// When container height is known, convert fixed pixel targets (pinned week 84px,
// bottom peek 38px) into `fr` shares so hiding MobileBottomBar or opening the
// soft keyboard never stretches the pinned week row.
// See ADR 2026-12-31-mobile-calendar-split-view.
const FALLBACK_EXPANDED_WEEK_FR = 0.95;
const FALLBACK_EXPANDED_PEEK_FR = 0.45;
const FALLBACK_EXPANDED_PANEL_WITH_PEEK_FR = 4.6; // 0.95 + 4.6 + 0.45 = 6.0
const FALLBACK_EXPANDED_PANEL_FULL_FR = 5.05; // 0.95 + 5.05 = 6.0
const PINNED_WEEK_TARGET_PX = 84;
const PEEK_ROW_TARGET_PX = 38;

function buildAccordionGridTemplateRows(
  expandedRowIndex: number,
  showPeek: boolean,
  containerHeightPx: number,
): string {
  // 13 tracks: [row0, panel0, row1, panel1, ..., row5, panel5, extraPeekAfterRow5]
  const tracks: string[] = [];
  if (expandedRowIndex < 0) {
    for (let i = 0; i < 6; i++) {
      tracks.push('1fr', '0fr');
    }
    tracks.push('0fr');
    return tracks.join(' ');
  }

  let weekFr: number;
  let peekFr: number;
  let panelFr: number;
  if (containerHeightPx > 0) {
    weekFr = Math.min(2.4, (PINNED_WEEK_TARGET_PX / containerHeightPx) * 6);
    peekFr = showPeek ? Math.min(1.2, (PEEK_ROW_TARGET_PX / containerHeightPx) * 6) : 0;
    panelFr = Math.max(0.5, 6 - weekFr - peekFr);
  } else {
    weekFr = FALLBACK_EXPANDED_WEEK_FR;
    peekFr = showPeek ? FALLBACK_EXPANDED_PEEK_FR : 0;
    panelFr = showPeek ? FALLBACK_EXPANDED_PANEL_WITH_PEEK_FR : FALLBACK_EXPANDED_PANEL_FULL_FR;
  }

  const fmt = (n: number) => `${Number(n.toFixed(4))}fr`;
  for (let i = 0; i < 6; i++) {
    if (i === expandedRowIndex) {
      tracks.push(fmt(weekFr), fmt(panelFr));
    } else if (showPeek && i === expandedRowIndex + 1) {
      tracks.push(fmt(peekFr), '0fr');
    } else {
      tracks.push('0fr', '0fr');
    }
  }
  tracks.push(showPeek && expandedRowIndex === 5 ? fmt(peekFr) : '0fr');
  return tracks.join(' ');
}

function useNarrowMonthGridMetrics() {
  const ref = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState({ capacity: DEFAULT_NARROW_CAPACITY, heightPx: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const heightPx = el.clientHeight;
      if (heightPx <= 0) return;
      const rowHeight = heightPx / 6;
      const capacity = Math.max(
        1,
        Math.floor((rowHeight - NARROW_CELL_METRICS.headerPx) / NARROW_CELL_METRICS.chipPitchPx),
      );
      setMetrics((prev) =>
        prev.capacity === capacity && prev.heightPx === heightPx ? prev : { capacity, heightPx },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, ...metrics };
}

/**
 * 移动端（< 768px）滴答清单式「月历行间原地撕开（In-Place Row Accordion）」视图：
 * 6 个周行始终保持在同一棵恒定总和（6fr）的 CSS Grid 树内，通过 `grid-template-rows`
 * 以 `duration-slow ease-spring` 平滑插值：
 * - 整月态（`expandedDay === null`）：6 行均分 `1fr`，每格展示每日简略文字色块，左右滑切月；
 * - 原地撕开态（`expandedDay !== null`）：选中周平滑留在顶部（`0.9fr`，保留全部文字色块与淡蓝高亮），
 *   其下方的详情槽原地撕开（`4.55fr` / `5.1fr`），下一周自然推至底部探出一截（`0.55fr`），
 *   其余周行平滑收折至 `0fr`；复点已选日、点/上滑底部探出周或下拉顶部周行即丝滑合拢回整月。
 *
 * See ADR 2026-12-31-mobile-calendar-split-view.
 */
export function MobileCalendarSplitView({
  anchor,
  expandedDay,
  periodLabel,
  locale,
  weekStartsOn,
  bucketsByDate,
  previewsByDate,
  eventsByDate,
  depsEnabled,
  isLoading,
  isError,
  hideSettled,
  monthPickerOpen,
  tagFilterBar,
  defaultTagIds,
  onMonthPickerOpenChange,
  onToggleHideSettled,
  onOpenDay,
  onCollapseToMonth,
  onSelectMonth,
  onStepMonth,
  onStepWeek,
  onJumpToday,
}: MobileCalendarSplitViewProps) {
  const { t } = useTranslation();
  const createTask = useCreateTask();
  const setExpandedId = useUiInteractionStore((s) => s.setExpandedId);
  const taskExpanded = useUiInteractionStore((s) => s.expandedId !== null);
  const multiSelectActive = useMultiSelectStore((s) => s.active);
  const bottomBarVisible = useMobileBottomBarVisible('/calendar');

  const isExpanded = expandedDay !== null;
  const { ref: accordionRef, capacity, heightPx: gridHeightPx } = useNarrowMonthGridMetrics();
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const anchorMonthKey = `${anchor.getFullYear()}-${anchor.getMonth()}`;
  const prevAnchorMonthKeyRef = useRef(anchorMonthKey);
  const prevGridHeightRef = useRef(gridHeightPx);
  const monthChangedThisRender = prevAnchorMonthKeyRef.current !== anchorMonthKey;
  // 容器高度在展开态发生变化时（例如 tabs 模式下展开任务隐藏底部导航栏），同步换算 fr 占比且跳过过渡，
  // 让顶部留驻周行严格锁死在固定像素高度、不跟着晃动。
  const heightChangedWhileExpanded =
    isExpanded && prevGridHeightRef.current > 0 && prevGridHeightRef.current !== gridHeightPx;
  const suppressGridTransition = monthChangedThisRender || heightChangedWhileExpanded;
  useEffect(() => {
    prevAnchorMonthKeyRef.current = anchorMonthKey;
    prevGridHeightRef.current = gridHeightPx;
  }, [anchorMonthKey, gridHeightPx]);

  // 合拢动画期间保留最后一次展开的日期内容，避免列表在 320ms 收缩前瞬间变空。
  const [renderedPanelDay, setRenderedPanelDay] = useState<Date | null>(expandedDay);
  useEffect(() => {
    if (expandedDay) {
      setRenderedPanelDay(expandedDay);
      return;
    }
    const timer = window.setTimeout(() => setRenderedPanelDay(null), ACCORDION_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [expandedDay]);

  const weekdayLabelsNarrow = useMemo(
    () => buildWeekdayLabels(locale, weekStartsOn, 'narrow'),
    [locale, weekStartsOn],
  );

  const monthCells = useMemo(() => buildMonthCells(anchor, weekStartsOn), [anchor, weekStartsOn]);

  const weekRows = useMemo(() => {
    const rows: Date[][] = [];
    for (let i = 0; i < monthCells.length; i += 7) {
      rows.push(monthCells.slice(i, i + 7));
    }
    return rows;
  }, [monthCells]);

  const expandedRowIndex = useMemo(() => {
    if (!expandedDay) return -1;
    return weekRows.findIndex((row) => row.some((date) => isSameDay(date, expandedDay)));
  }, [expandedDay, weekRows]);

  const renderedPanelRowIndex = useMemo(() => {
    if (!renderedPanelDay) return -1;
    return weekRows.findIndex((row) => row.some((date) => isSameDay(date, renderedPanelDay)));
  }, [renderedPanelDay, weekRows]);

  // 第 6 周展开时，底部探出的第 7 行展示紧接其后的下一周（跨月）。
  const extraNextWeekCells = useMemo(() => {
    const last = monthCells[monthCells.length - 1];
    return last ? buildWeekCells(addCalendarDaysLocal(last, 1), weekStartsOn) : [];
  }, [monthCells, weekStartsOn]);

  const showPeek = isExpanded && !taskExpanded && !multiSelectActive;
  const gridTemplateRows = useMemo(
    () => buildAccordionGridTemplateRows(expandedRowIndex, showPeek, gridHeightPx),
    [expandedRowIndex, showPeek, gridHeightPx],
  );

  const panelDay = expandedDay ?? renderedPanelDay;
  const panelKey = panelDay ? toInputDateValue(panelDay) : '';
  const panelBucket = panelDay
    ? (bucketsByDate.get(panelKey) ?? EMPTY_CALENDAR_DAY_BUCKET)
    : EMPTY_CALENDAR_DAY_BUCKET;
  const panelEvents = panelDay ? (eventsByDate.get(panelKey) ?? []) : [];
  const panelPreviews = panelDay ? (previewsByDate.get(panelKey) ?? []) : [];

  const today = startOfToday();
  const viewingToday =
    anchor.getFullYear() === today.getFullYear() &&
    anchor.getMonth() === today.getMonth() &&
    (!expandedDay || isSameDay(expandedDay, today));

  const panelDateHeading = useMemo(() => {
    if (!panelDay) return { dateText: '', weekdayText: '' };
    return {
      dateText: new Intl.DateTimeFormat(locale, {
        month: 'long',
        day: 'numeric',
      }).format(panelDay),
      weekdayText: new Intl.DateTimeFormat(locale, {
        weekday: 'short',
      }).format(panelDay),
    };
  }, [locale, panelDay]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }, []);

  const handleMonthTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (isExpanded) return;
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = e.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_HORIZONTAL_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
        onStepMonth(dx < 0 ? 1 : -1);
      }
    },
    [isExpanded, onStepMonth],
  );

  const handlePinnedWeekTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      e.stopPropagation();
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = e.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (absX >= SWIPE_HORIZONTAL_PX && absX > absY * 1.5) {
        onStepWeek(dx < 0 ? 1 : -1);
      } else if (dy >= SWIPE_VERTICAL_PX && absY > absX * 1.3) {
        onCollapseToMonth();
      }
    },
    [onCollapseToMonth, onStepWeek],
  );

  const handlePeekTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      e.stopPropagation();
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = e.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (dy <= -SWIPE_VERTICAL_PX && Math.abs(dy) > Math.abs(dx) * 1.3) {
        onCollapseToMonth();
      }
    },
    [onCollapseToMonth],
  );

  const handleAddTask = useCallback(() => {
    if (createTask.isPending) return;
    const targetDate = expandedDay ?? startOfToday();
    const targetKey = toInputDateValue(targetDate);
    // Pre-generate UUID and expand immediately on the same frame (instant task creation).
    // See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
    const id = crypto.randomUUID();
    onOpenDay(targetDate, id);
    useSelectionStore.getState().setSelection([id]);
    createTask.mutate(
      {
        id,
        title: '',
        start: Start.ANYTIME,
        scheduledDate: targetKey,
        ...(defaultTagIds && defaultTagIds.length > 0 ? { tagIds: defaultTagIds } : {}),
      },
      {
        onSuccess: (created) => {
          if (created.id !== id) {
            setExpandedId(created.id);
            useSelectionStore.getState().setSelection([created.id]);
          }
        },
        onError: () => toast.error(t('common:createFailed')),
      },
    );
  }, [createTask, defaultTagIds, expandedDay, onOpenDay, setExpandedId, t]);

  return (
    <div
      data-testid="mobile-calendar-split-view"
      data-calendar-mode={isExpanded ? 'day' : 'month'}
      className={cn(
        'flex h-full min-h-0 flex-col overflow-hidden transition-colors duration-slow ease-spring motion-reduce:transition-none',
        isExpanded ? 'bg-sidebar dark:bg-background' : 'bg-background',
      )}
    >
      {/* 紧凑单行顶栏：左年月选择器，右「今天 + 隐藏已了结」 */}
      <div className="flex shrink-0 items-center justify-between gap-1 px-2">
        <CalendarMonthPicker
          anchor={anchor}
          locale={locale}
          label={periodLabel}
          open={monthPickerOpen}
          onOpenChange={onMonthPickerOpenChange}
          onSelect={onSelectMonth}
          align="start"
          triggerClassName="px-2 text-lg font-semibold leading-none"
        />
        <div className="flex items-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onJumpToday}
            className={cn(
              'h-11 px-2.5 text-body font-medium',
              viewingToday ? 'text-muted-foreground' : 'text-primary',
            )}
          >
            {t('calendar:today')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t(hideSettled ? 'calendar:showSettled' : 'calendar:hideSettled')}
            aria-pressed={hideSettled}
            onClick={onToggleHideSettled}
            className={cn('h-11 w-11', hideSettled && 'bg-accent text-foreground')}
          >
            {hideSettled ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
        </div>
      </div>

      {!isLoading && !isError && tagFilterBar && (
        <div className="shrink-0 px-3 pb-1.5">
          <TagFilterBar {...tagFilterBar} />
        </div>
      )}

      {isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : isLoading ? null : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 星期标题行始终吸顶对齐，整月 ↔ 原地撕开切换零水平偏移 */}
          <div className="grid shrink-0 grid-cols-7 pb-1">
            {weekdayLabelsNarrow.map((label, i) => (
              <span
                key={`${label}-${i}`}
                className="text-center text-[11px] font-medium text-muted-foreground"
              >
                {label}
              </span>
            ))}
          </div>

          {/* 恒定 6fr 总和的 13 轨道单树 Grid：原地撕开/合拢时真实滑动过渡，零 DOM 销毁闪跳 */}
          <div
            ref={accordionRef}
            data-testid="mobile-calendar-month-overview"
            aria-label={t(isExpanded ? 'calendar:weekStripLabel' : 'calendar:monthGridLabel')}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleMonthTouchEnd}
            style={{ gridTemplateRows }}
            className={cn(
              'grid min-h-0 flex-1 select-none overflow-hidden motion-reduce:transition-none',
              !isExpanded && 'border-b border-border/60',
              !suppressGridTransition &&
                'transition-[grid-template-rows] duration-slow ease-spring',
            )}
          >
            {weekRows.map((rowDates, rowIndex) => {
              const isPinnedRow = isExpanded && rowIndex === expandedRowIndex;
              const isPeekRow = showPeek && rowIndex === expandedRowIndex + 1;
              const isRowVisible = !isExpanded || isPinnedRow || isPeekRow;
              const isPanelOpen = isExpanded && rowIndex === expandedRowIndex;
              const isPanelRendered =
                isPanelOpen || (!isExpanded && rowIndex === renderedPanelRowIndex);

              return (
                <Fragment key={toInputDateValue(rowDates[0])}>
                  {/* 周行（7 天格）：整月态均分 1fr，展开态选中行平滑留顶，下一行以纯净日期数字探底 */}
                  <div
                    data-testid={isPinnedRow ? 'mobile-calendar-pinned-week' : undefined}
                    aria-hidden={!isRowVisible || undefined}
                    {...(!isRowVisible && { inert: '' })}
                    onTouchStart={isPinnedRow ? handleTouchStart : undefined}
                    onTouchEnd={isPinnedRow ? handlePinnedWeekTouchEnd : undefined}
                    className={cn(
                      'relative grid min-h-0 grid-cols-7 overflow-hidden motion-reduce:transition-none',
                      !monthChangedThisRender && 'transition-opacity duration-slow ease-spring',
                      isRowVisible ? 'opacity-100' : 'pointer-events-none opacity-0',
                      isPinnedRow && 'px-0.5 pb-1',
                      isPeekRow && 'border-t border-border/60 pt-1.5',
                    )}
                  >
                    {rowDates.map((date) => {
                      const dateKey = toInputDateValue(date);
                      const bucket = bucketsByDate.get(dateKey) ?? EMPTY_CALENDAR_DAY_BUCKET;
                      const selected = isPinnedRow && !!expandedDay && isSameDay(date, expandedDay);
                      return (
                        <CalendarDayCell
                          key={dateKey}
                          date={date}
                          tasks={bucket.scheduledTasks}
                          projects={bucket.scheduledProjects}
                          deadlineProjects={bucket.deadlineProjects}
                          deadlineTasks={bucket.deadlineTasks}
                          previews={previewsByDate.get(dateKey)}
                          events={eventsByDate.get(dateKey)}
                          depsEnabled={depsEnabled}
                          capacity={capacity}
                          outOfMonth={!isPinnedRow && date.getMonth() !== anchor.getMonth()}
                          selectedDay={selected}
                          demoteTodayFill={isPinnedRow && !selected}
                          interactiveChips={false}
                          hideChips={isPeekRow}
                          borderless={isPinnedRow || isPeekRow}
                          onOpen={(clickedDate) => {
                            if (selected) {
                              onCollapseToMonth();
                            } else {
                              onOpenDay(clickedDate);
                            }
                          }}
                        />
                      );
                    })}

                    {/* 底部探出周的点击/上滑合拢遮罩 */}
                    {isPeekRow && (
                      <button
                        type="button"
                        data-testid="mobile-calendar-next-week-peek"
                        aria-label={t('calendar:expandToMonth')}
                        onClick={onCollapseToMonth}
                        onTouchStart={handleTouchStart}
                        onTouchEnd={handlePeekTouchEnd}
                        className="absolute inset-0 z-10 cursor-pointer bg-gradient-to-t from-sidebar/80 via-transparent to-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 dark:from-background/80"
                      />
                    )}
                  </div>

                  {/* 行间原地撕开的抬升纸面详情层（亮色纯白纸面 / 暗色抬升 card + 顶部微圆角与发丝边） */}
                  <div
                    data-testid={isPanelOpen ? 'mobile-calendar-day-panel' : undefined}
                    aria-hidden={!isPanelOpen || undefined}
                    {...(!isPanelOpen && { inert: '' })}
                    className={cn(
                      'min-h-0 overflow-hidden transition-opacity duration-base ease-expand motion-reduce:transition-none',
                      isPanelOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
                    )}
                  >
                    {isPanelRendered && panelDay && (
                      <div className="h-full overflow-y-auto border-t border-border/70 bg-background px-2 pb-[calc(5.5rem+var(--kb-inset,0px))] pt-3 [scrollbar-width:none] dark:bg-card [&::-webkit-scrollbar]:hidden">
                        <div className="flex items-baseline gap-2 px-2 pb-2 pt-0.5">
                          <h2 className="text-title-2 text-foreground">
                            {panelDateHeading.dateText}
                          </h2>
                          <span className="text-body text-muted-foreground">
                            {panelDateHeading.weekdayText}
                          </span>
                        </div>
                        <CalendarDayContent
                          tasks={panelBucket.scheduledTasks}
                          projects={panelBucket.scheduledProjects}
                          deadlineProjects={panelBucket.deadlineProjects}
                          deadlineTasks={panelBucket.deadlineTasks}
                          previews={panelPreviews}
                          events={panelEvents}
                          allowMultiSelect
                        />
                      </div>
                    )}
                  </div>
                </Fragment>
              );
            })}

            {/* 第 6 周展开时的第 7 行跨月探出周（纯净日期数字，无半截色块） */}
            <div
              aria-hidden={!(showPeek && expandedRowIndex === 5) || undefined}
              {...(!(showPeek && expandedRowIndex === 5) && { inert: '' })}
              className={cn(
                'relative grid min-h-0 grid-cols-7 overflow-hidden pt-1.5 motion-reduce:transition-none',
                !monthChangedThisRender && 'transition-opacity duration-slow ease-spring',
                showPeek && expandedRowIndex === 5
                  ? 'border-t border-border/60 opacity-100'
                  : 'pointer-events-none border-t-0 opacity-0',
              )}
            >
              {extraNextWeekCells.map((date) => {
                const dateKey = toInputDateValue(date);
                return (
                  <div
                    key={dateKey}
                    className="flex min-w-0 items-start justify-center pt-0.5 opacity-45"
                  >
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {date.getDate()}
                    </span>
                  </div>
                );
              })}
              {showPeek && expandedRowIndex === 5 && (
                <button
                  type="button"
                  data-testid="mobile-calendar-next-week-peek"
                  aria-label={t('calendar:expandToMonth')}
                  onClick={onCollapseToMonth}
                  onTouchStart={handleTouchStart}
                  onTouchEnd={handlePeekTouchEnd}
                  className="absolute inset-0 z-10 cursor-pointer bg-gradient-to-t from-sidebar/80 via-transparent to-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 dark:from-background/80"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* 右下角浮动新建按钮：与 MobileFab 同形同位，展开态与多选态自动让位 */}
      {!isLoading && !isError && !multiSelectActive && (
        <div
          aria-hidden={taskExpanded || undefined}
          {...(taskExpanded && { inert: '' })}
          className={cn(
            'fixed right-5 z-40 transition-[opacity,transform] duration-base ease-spring md:hidden',
            taskExpanded ? 'pointer-events-none scale-75 opacity-0' : 'scale-100 opacity-100',
            bottomBarVisible
              ? 'bottom-[calc(4.75rem+var(--safe-area-bottom)+var(--kb-inset,0px))]'
              : 'bottom-[calc(1.25rem+var(--safe-area-bottom)+var(--kb-inset,0px))]',
          )}
        >
          <Button
            type="button"
            size="icon"
            aria-label={t('calendar:addTask')}
            disabled={createTask.isPending}
            onClick={handleAddTask}
            className="h-14 w-14 rounded-full shadow-popover"
          >
            <Plus className="h-6 w-6" />
          </Button>
        </div>
      )}
    </div>
  );
}
