import {
  addCalendarDaysLocal,
  addMonths,
  buildMonthCells,
  EMPTY_CALENDAR_DAY_BUCKET,
  groupCalendarDayBuckets,
  i18n,
  isSameDay,
  startOfToday,
  toInputDateValue,
  useCalendarDay,
  useCalendarEvents,
  useEffectiveTags,
  useFeatureEnabled,
  useFeedQuery,
  useMultiSelectStore,
  usePreferencesStore,
  useProjectsQuery,
  useRepeatPreviews,
  useScheduledTasksQuery,
  useSelectionScope,
  useTaskRowSelection,
  useUiInteractionStore,
  useUpdateTask,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';
import {
  Start,
  type ProjectFeedItem,
  type ProjectResponseDto,
  type TaskFeedItem,
  type TaskResponseDto,
} from '@taskora/shared';
import { CalendarRange, CheckCircle2, ChevronLeft, ChevronRight, EyeOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { CalendarDaySheet } from '@/components/calendar/CalendarDaySheet';
import { CalendarMonthGrid } from '@/components/calendar/CalendarMonthGrid';
import { CalendarMonthPicker } from '@/components/calendar/CalendarMonthPicker';
import { MobileCalendarSplitView } from '@/components/calendar/MobileCalendarSplitView';
import { PageHeading } from '@/components/layout/PageHeading';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/hint';
import { useIsDesktop } from '../lib/use-media-query';
import { cn } from '@/lib/utils';

type CalendarTagFilterItem =
  | { kind: 'task'; id: string; item: TaskResponseDto | TaskFeedItem }
  | { kind: 'project'; id: string; item: ProjectResponseDto | ProjectFeedItem };

const EMPTY_EVENTS = new Map<string, DayCalendarEvent[]>();
const EMPTY_PREVIEWS = new Map<string, RepeatPreview[]>();

function parseDateParam(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null;
  }
  return date;
}

function parseMonthParam(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return null;
  const [y, m] = value.split('-').map(Number);
  if (m < 1 || m > 12) return null;
  return new Date(y, m - 1, 1);
}

/** 切到某个目标月份时，若包含今天则选中今天，否则选中该月 1 日。 */
function defaultSelectedDayForMonth(monthAnchor: Date): Date {
  const today = startOfToday();
  if (
    monthAnchor.getFullYear() === today.getFullYear() &&
    monthAnchor.getMonth() === today.getMonth()
  ) {
    return today;
  }
  return new Date(monthAnchor.getFullYear(), monthAnchor.getMonth(), 1);
}

export default function Calendar() {
  // 跨午夜时重渲染，刷新「今天」格的高亮。
  useCalendarDay();
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: tasks = [], isLoading, isError } = useScheduledTasksQuery();
  const { data: projects = [] } = useProjectsQuery();
  const { data: deadlineItems = [] } = useFeedQuery('deadlines');
  const effectiveTags = useEffectiveTags();
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const weekStartsOn = usePreferencesStore((s) => s.weekStartsOn);
  const setExpandedId = useUiInteractionStore((s) => s.setExpandedId);
  const updateTask = useUpdateTask();

  const [anchor, setAnchor] = useState(() => startOfToday());
  // 移动端原地展开的日期（null 为整屏 6×7 文字月历总览）；桌面端点击日格打开居中 CalendarDaySheet。
  const [mobileExpandedDay, setMobileExpandedDay] = useState<Date | null>(null);
  const [openDay, setOpenDay] = useState<Date | null>(null);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [hideSettled, setHideSettled] = useState(false);

  const handleRescheduleTask = useCallback(
    (task: TaskResponseDto, targetDateKey: string) => {
      updateTask.mutate(
        { id: task.id, data: { start: Start.ANYTIME, scheduledDate: targetDateKey } },
        { onError: () => toast.error(t('calendar:rescheduleFailed')) },
      );
    },
    [updateTask, t],
  );

  const handleOpenDay = useCallback(
    (date: Date, expandTaskId?: string) => {
      setOpenDay(date);
      if (expandTaskId) setExpandedId(expandTaskId);
    },
    [setExpandedId],
  );

  const clearTransientSelection = useCallback(() => {
    setExpandedId(null);
    useMultiSelectStore.getState().exit();
  }, [setExpandedId]);

  const handleCollapseMobileToMonth = useCallback(() => {
    clearTransientSelection();
    setMobileExpandedDay(null);
  }, [clearTransientSelection]);

  const handleOpenMobileDay = useCallback(
    (date: Date, expandTaskId?: string) => {
      if (!mobileExpandedDay || !isSameDay(date, mobileExpandedDay)) {
        useMultiSelectStore.getState().exit();
      }
      setMobileExpandedDay(date);
      // 若目标日期已在当前 6×7 月网格内（例如 12 月第 6 行里的 1 月 1 日），保持 anchor 不变，
      // 避免 DOM 周行瞬间重排（从第 6 行瞬移到第 1 行）打断原地撕开/合拢动画；
      // 仅当目标日期超出当前 42 格边界（如周条跨月横滑）时才切换 anchor 月份。
      const currentCells = buildMonthCells(anchor, weekStartsOn);
      const inCurrentGrid = currentCells.some((cell) => isSameDay(cell, date));
      if (!inCurrentGrid) {
        setAnchor(new Date(date.getFullYear(), date.getMonth(), 1));
      }
      if (expandTaskId) setExpandedId(expandTaskId);
      else setExpandedId(null);
    },
    [anchor, mobileExpandedDay, setExpandedId, weekStartsOn],
  );

  const handleSelectMobileMonth = useCallback(
    (nextAnchor: Date) => {
      clearTransientSelection();
      setAnchor(nextAnchor);
      setMobileExpandedDay((prev) => (prev ? defaultSelectedDayForMonth(nextAnchor) : null));
    },
    [clearTransientSelection],
  );

  const handleStepMobileMonth = useCallback(
    (direction: 1 | -1) => {
      const nextAnchor = addMonths(anchor, direction);
      handleSelectMobileMonth(nextAnchor);
    },
    [anchor, handleSelectMobileMonth],
  );

  const handleStepMobileWeek = useCallback(
    (direction: 1 | -1) => {
      const base = mobileExpandedDay ?? startOfToday();
      const nextDate = addCalendarDaysLocal(base, direction * 7);
      handleOpenMobileDay(nextDate);
    },
    [handleOpenMobileDay, mobileExpandedDay],
  );

  const handleMobileJumpToday = useCallback(() => {
    const today = startOfToday();
    setAnchor(today);
    if (mobileExpandedDay) {
      handleOpenMobileDay(today);
    }
  }, [handleOpenMobileDay, mobileExpandedDay]);

  // 支持从外部入口（如安卓日历小组件）以 /calendar?date=YYYY-MM-DD 或 ?month=YYYY-MM 直达并消费参数。
  const dateParam = searchParams.get('date');
  const monthParam = searchParams.get('month');
  useEffect(() => {
    const targetDay = parseDateParam(dateParam);
    const targetMonth = targetDay
      ? new Date(targetDay.getFullYear(), targetDay.getMonth(), 1)
      : parseMonthParam(monthParam);
    if (!targetDay && !targetMonth) return;

    if (targetMonth) setAnchor(targetMonth);
    if (targetDay) {
      setMobileExpandedDay(targetDay);
      setOpenDay(isDesktop ? targetDay : null);
    } else if (targetMonth) {
      setMobileExpandedDay(null);
      setOpenDay(null);
    }

    const next = new URLSearchParams(searchParams);
    next.delete('date');
    next.delete('month');
    setSearchParams(next, { replace: true });
  }, [dateParam, isDesktop, monthParam, searchParams, setSearchParams]);

  // 路由级键盘切月：仅桌面端、无弹层、非输入态、无修饰键时响应（全局 keymap 刻意不绑定裸左右键与 Home）。
  // See ADR 2026-12-28-calendar-month-enhancements.
  useEffect(() => {
    if (!isDesktop || openDay !== null || monthPickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setAnchor((prev) => addMonths(prev, -1));
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        setAnchor((prev) => addMonths(prev, 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setAnchor(startOfToday());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDesktop, openDay, monthPickerOpen]);

  const scheduledProjects = useMemo(
    () => projects.filter((project) => project.scheduledDate !== null),
    [projects],
  );

  // 汇总所有上日历的领域条目供 TagFilterBar 按 Effective Tags 统一过滤。
  const tagFilterItems = useMemo<CalendarTagFilterItem[]>(() => {
    const seen = new Set<string>();
    const out: CalendarTagFilterItem[] = [];
    for (const task of tasks) {
      if (!task.scheduledDate) continue;
      const key = `task:${task.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: 'task', id: task.id, item: task });
    }
    for (const project of scheduledProjects) {
      const key = `project:${project.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: 'project', id: project.id, item: project });
    }
    for (const entry of deadlineItems) {
      if (!entry.dueDate) continue;
      const key = `${entry.type}:${entry.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (entry.type === 'task') out.push({ kind: 'task', id: entry.id, item: entry });
      else out.push({ kind: 'project', id: entry.id, item: entry });
    }
    return out;
  }, [tasks, scheduledProjects, deadlineItems]);

  const effectiveTagsOfCalendarItem = useCallback(
    (entry: CalendarTagFilterItem) =>
      entry.kind === 'task'
        ? effectiveTags.ofTask(entry.item)
        : effectiveTags.ofProject(entry.item),
    [effectiveTags],
  );

  const {
    visible: matchedTagItems,
    filtering,
    bar,
  } = useTagFilter(tagFilterItems, effectiveTagsOfCalendarItem);

  const { visibleTasks, visibleProjects, visibleDeadlineItems } = useMemo(() => {
    if (!filtering) {
      return {
        visibleTasks: tasks,
        visibleProjects: scheduledProjects,
        visibleDeadlineItems: deadlineItems,
      };
    }
    const allowedTasks = new Set<string>();
    const allowedProjects = new Set<string>();
    for (const entry of matchedTagItems) {
      if (entry.kind === 'task') allowedTasks.add(entry.id);
      else allowedProjects.add(entry.id);
    }
    return {
      visibleTasks: tasks.filter((task) => allowedTasks.has(task.id)),
      visibleProjects: scheduledProjects.filter((project) => allowedProjects.has(project.id)),
      visibleDeadlineItems: deadlineItems.filter((entry) =>
        entry.type === 'task' ? allowedTasks.has(entry.id) : allowedProjects.has(entry.id),
      ),
    };
  }, [filtering, matchedTagItems, tasks, scheduledProjects, deadlineItems]);

  const bucketsByDate = useMemo(
    () =>
      groupCalendarDayBuckets({
        tasks: visibleTasks,
        projects: visibleProjects,
        deadlineItems: visibleDeadlineItems,
        hideSettled,
      }),
    [visibleTasks, visibleProjects, visibleDeadlineItems, hideSettled],
  );

  // 日历订阅的日程（ADR 2026-10-10-calendar-subscriptions-fetched-by-hub）：按当前月网格的 6 周区间查询
  const [gridFrom, gridTo] = useMemo(() => {
    const cells = buildMonthCells(anchor, weekStartsOn);
    return [toInputDateValue(cells[0]), toInputDateValue(cells[cells.length - 1])];
  }, [anchor, weekStartsOn]);
  const rawEventsByDate = useCalendarEvents(gridFrom, gridTo);
  const eventsByDate = filtering ? EMPTY_EVENTS : rawEventsByDate;

  // 下次预告：只读，排在当天真实条目之后，不进 Selection；按 Tag 过滤时隐藏。
  const previews = useRepeatPreviews();
  const previewsByDate = useMemo(() => {
    if (filtering) return EMPTY_PREVIEWS;
    const map = new Map<string, RepeatPreview[]>();
    for (const preview of previews) {
      const list = map.get(preview.dateKey);
      if (list) list.push(preview);
      else map.set(preview.dateKey, [preview]);
    }
    return map;
  }, [previews, filtering]);

  // 注册可遍历行（跟随过滤与 hideSettled 后的可见计划任务；键盘动作经全局 keymap 生效）。
  const { selectedIds } = useTaskRowSelection();
  const rows = useMemo(
    () =>
      visibleTasks
        .filter((task) => !hideSettled || task.status === 'ACTIVE')
        .map((task) => ({
          id: task.id,
          kind: 'task' as const,
          completed: task.status === 'COMPLETED',
          cancelled: task.status === 'CANCELLED',
          tagIds: (task.tags ?? []).map((tag) => tag.id),
          item: task,
        })),
    [visibleTasks, hideSettled],
  );
  useSelectionScope(rows);

  const step = (direction: 1 | -1) => {
    setAnchor((prev) => addMonths(prev, direction));
  };

  const periodLabel = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(i18n.language, {
      month: 'long',
      year: 'numeric',
    });
    const labelAnchor = !isDesktop && mobileExpandedDay ? mobileExpandedDay : anchor;
    return formatter.format(labelAnchor);
  }, [anchor, i18n.language, isDesktop, mobileExpandedDay]);

  const openDayKey = openDay ? toInputDateValue(openDay) : '';
  const openBucket = openDay
    ? (bucketsByDate.get(openDayKey) ?? EMPTY_CALENDAR_DAY_BUCKET)
    : EMPTY_CALENDAR_DAY_BUCKET;
  const activeTagId =
    bar.filter?.kind === 'tag' ? bar.filter.path[bar.filter.path.length - 1] : undefined;
  const defaultTagIds = activeTagId ? [activeTagId] : undefined;

  // Mobile (< 768px) uses the inline collapsible split view so day switching never
  // requires a modal sheet and native Multi-Select / ExpandedTaskToolbar stay unblocked.
  // See ADR 2026-12-31-mobile-calendar-split-view.
  if (!isDesktop) {
    return (
      <MobileCalendarSplitView
        anchor={anchor}
        expandedDay={mobileExpandedDay}
        periodLabel={periodLabel}
        locale={i18n.language}
        weekStartsOn={weekStartsOn}
        bucketsByDate={bucketsByDate}
        previewsByDate={previewsByDate}
        eventsByDate={eventsByDate}
        depsEnabled={depsEnabled}
        isLoading={isLoading}
        isError={isError}
        hideSettled={hideSettled}
        monthPickerOpen={monthPickerOpen}
        tagFilterBar={bar.options ? bar : null}
        defaultTagIds={defaultTagIds}
        onMonthPickerOpenChange={setMonthPickerOpen}
        onToggleHideSettled={() => setHideSettled((prev) => !prev)}
        onOpenDay={handleOpenMobileDay}
        onCollapseToMonth={handleCollapseMobileToMonth}
        onSelectMonth={handleSelectMobileMonth}
        onStepMonth={handleStepMobileMonth}
        onStepWeek={handleStepMobileWeek}
        onJumpToday={handleMobileJumpToday}
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 pb-4 max-md:gap-2 max-md:pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2 max-md:px-4">
        <PageHeading nav="/calendar">{t('nav:calendar')}</PageHeading>
      </div>

      {!isLoading && !isError && bar.options && (
        <div className="max-md:px-4">
          <TagFilterBar {...bar} />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 max-md:px-2">
        <div className="flex items-center gap-1">
          <Hint label={t('calendar:previous')}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('calendar:previous')}
              onClick={() => step(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </Hint>
          <Hint label={t('calendar:next')}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('calendar:next')}
              onClick={() => step(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </Hint>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => setAnchor(startOfToday())}
          >
            <CalendarRange className="h-4 w-4" />
            {t('calendar:today')}
          </Button>
          <Hint label={t(hideSettled ? 'calendar:showSettled' : 'calendar:hideSettled')}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t(hideSettled ? 'calendar:showSettled' : 'calendar:hideSettled')}
              aria-pressed={hideSettled}
              onClick={() => setHideSettled((prev) => !prev)}
              className={cn(hideSettled && 'bg-accent text-foreground')}
            >
              {hideSettled ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
          </Hint>
        </div>
        <div className="max-md:pr-2">
          <CalendarMonthPicker
            anchor={anchor}
            locale={i18n.language}
            label={periodLabel}
            open={monthPickerOpen}
            onOpenChange={setMonthPickerOpen}
            onSelect={setAnchor}
          />
        </div>
      </div>

      {isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : isLoading ? null : (
        <CalendarMonthGrid
          anchor={anchor}
          bucketsByDate={bucketsByDate}
          previewsByDate={previewsByDate}
          eventsByDate={eventsByDate}
          depsEnabled={depsEnabled}
          weekStartsOn={weekStartsOn}
          locale={i18n.language}
          selectedIds={selectedIds}
          onOpenDay={handleOpenDay}
          onRescheduleTask={handleRescheduleTask}
        />
      )}

      <CalendarDaySheet
        date={openDay}
        tasks={openBucket.scheduledTasks}
        projects={openBucket.scheduledProjects}
        deadlineProjects={openBucket.deadlineProjects}
        deadlineTasks={openBucket.deadlineTasks}
        previews={openDay ? (previewsByDate.get(openDayKey) ?? []) : []}
        events={openDay ? (eventsByDate.get(openDayKey) ?? []) : []}
        defaultTagIds={defaultTagIds}
        onClose={() => setOpenDay(null)}
      />
    </div>
  );
}
