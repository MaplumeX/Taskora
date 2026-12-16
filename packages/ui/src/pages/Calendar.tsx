import {
  buildMonthCells,
  useCalendarDay,
  useCalendarEvents,
  useScheduledTasksQuery,
  useRepeatPreviews,
  useSelectionScope,
  useTaskRowSelection,
  usePreferencesStore,
  addMonths,
  groupByScheduledDate,
  i18n,
  startOfToday,
  toInputDateValue,
  type RepeatPreview,
} from '@taskora/api';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react';

import { CalendarDaySheet } from '@/components/calendar/CalendarDaySheet';
import { CalendarMonthGrid } from '@/components/calendar/CalendarMonthGrid';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/hint';
import { PageHeading } from '@/components/layout/PageHeading';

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

export default function Calendar() {
  // 跨午夜时重渲染，刷新「今天」格的高亮。
  useCalendarDay();
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: tasks = [], isLoading, isError } = useScheduledTasksQuery();
  const weekStartsOn = usePreferencesStore((s) => s.weekStartsOn);

  const [anchor, setAnchor] = useState(() => startOfToday());
  // 点日格打开当天的完整列表（窄屏底部面板 / 宽屏居中卡片）。
  const [openDay, setOpenDay] = useState<Date | null>(null);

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
    setOpenDay(targetDay);

    const next = new URLSearchParams(searchParams);
    next.delete('date');
    next.delete('month');
    setSearchParams(next, { replace: true });
  }, [dateParam, monthParam, searchParams, setSearchParams]);

  const tasksByDate = useMemo(() => groupByScheduledDate(tasks), [tasks]);
  // 日历订阅的日程（ADR 2026-10-10-calendar-subscriptions-fetched-by-hub）：按当前月网格的 6 周区间查询
  const [gridFrom, gridTo] = useMemo(() => {
    const cells = buildMonthCells(anchor, weekStartsOn);
    return [toInputDateValue(cells[0]), toInputDateValue(cells[cells.length - 1])];
  }, [anchor, weekStartsOn]);
  const eventsByDate = useCalendarEvents(gridFrom, gridTo);
  // 下次预告：只读，排在当天真实任务之后，不进 Selection
  const previews = useRepeatPreviews();
  const previewsByDate = useMemo(() => {
    const map = new Map<string, RepeatPreview[]>();
    for (const preview of previews) {
      const list = map.get(preview.dateKey);
      if (list) list.push(preview);
      else map.set(preview.dateKey, [preview]);
    }
    return map;
  }, [previews]);

  // 注册可遍历行（按当前月网格顺序；键盘动作经全局 keymap 生效）。
  const { selectedIds } = useTaskRowSelection();
  const rows = useMemo(
    () =>
      tasks.map((t) => ({
        id: t.id,
        kind: 'task' as const,
        completed: t.status === 'COMPLETED',
        cancelled: t.status === 'CANCELLED',
        tagIds: (t.tags ?? []).map((tag) => tag.id),
        item: t,
      })),
    [tasks],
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
    return formatter.format(anchor);
  }, [anchor, i18n.language]);

  return (
    <div className="flex h-full flex-col gap-3 pb-4 max-md:gap-2 max-md:pb-2">
      {/* 窄屏网格贴边（MainContent 不给左右内边距），页头自行补齐 */}
      <div className="flex flex-wrap items-center justify-between gap-2 max-md:px-4">
        <PageHeading nav="/calendar">{t('nav:calendar')}</PageHeading>
      </div>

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
        </div>
        <span className="text-title-2 text-foreground max-md:pr-2">
          {periodLabel}
        </span>
      </div>

      {isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : isLoading ? null : (
        <CalendarMonthGrid
          anchor={anchor}
          tasksByDate={tasksByDate}
          previewsByDate={previewsByDate}
          eventsByDate={eventsByDate}
          weekStartsOn={weekStartsOn}
          locale={i18n.language}
          selectedIds={selectedIds}
          onOpenDay={setOpenDay}
        />
      )}

      <CalendarDaySheet
        date={openDay}
        tasks={openDay ? (tasksByDate.get(toInputDateValue(openDay)) ?? []) : []}
        previews={openDay ? (previewsByDate.get(toInputDateValue(openDay)) ?? []) : []}
        events={openDay ? (eventsByDate.get(toInputDateValue(openDay)) ?? []) : []}
        onClose={() => setOpenDay(null)}
      />
    </div>
  );
}
