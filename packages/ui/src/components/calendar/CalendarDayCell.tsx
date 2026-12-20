import { useTranslation } from 'react-i18next';

import type { TaskResponseDto } from '@taskora/shared';

import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import {
  i18n,
  isOverdue,
  isToday,
  parseCalendarDate,
  toInputDateValue,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';
import { CALENDAR_COLOR_CLASS } from './calendarColors';

interface Props {
  date: Date;
  tasks: TaskResponseDto[];
  /** 下次预告：虚线弱化色块排在任务之后，占格位但不计入任务数。 */
  previews?: RepeatPreview[];
  /** 日历订阅的日程：订阅颜色左边线的色块，排在任务之前。 */
  events?: DayCalendarEvent[];
  /** 格内最多可放的色块行数（含「+N」行）。 */
  capacity: number;
  outOfMonth?: boolean;
  /** 键盘 Selection 当前选中的任务 id（色块描边高亮）。 */
  selectedIds?: string[];
  onOpen: (date: Date) => void;
}

/** 色块外形（任务与下次预告共用）；尺寸需与 CalendarMonthGrid 的容量常量一致。 */
const CHIP_CLASS =
  'block h-[14px] shrink-0 overflow-hidden whitespace-nowrap rounded-[3px] px-0.5 text-[10px] leading-[14px] md:h-5 md:text-ellipsis md:rounded md:px-1.5 md:text-xs md:leading-5';

/** 截止日期 ≤ 今天（到期 / 逾期）的未了结任务：红色语义只属于 Deadline。 */
function isDeadlineUrgent(task: TaskResponseDto): boolean {
  if (!task.dueDate || task.status !== 'ACTIVE') return false;
  const due = parseCalendarDate(task.dueDate);
  return isOverdue(due) || isToday(due);
}

/**
 * 月网格日格（滴答清单式）：日期 + 浅底任务色块，超长截断。整格是一个
 * 按钮，点击打开当天的完整列表（CalendarDaySheet）；格内不承担单条任务
 * 的操作。窄屏 10px 小字、不加省略号以多挤一个字；宽屏 12px 并加省略号。
 * 尺寸需与 CalendarMonthGrid 的容量常量保持一致。
 */
export function CalendarDayCell({
  date,
  tasks,
  previews = [],
  events = [],
  capacity,
  outOfMonth = false,
  selectedIds = [],
  onOpen,
}: Props) {
  const { t } = useTranslation();
  const todayCell = isToday(date);

  const entries = [
    ...events.map((entry) => ({ kind: 'event' as const, entry })),
    ...tasks.map((task) => ({ kind: 'task' as const, task })),
    ...previews.map((preview) => ({ kind: 'preview' as const, preview })),
  ];
  const overflow = entries.length > capacity;
  const visible = overflow ? entries.slice(0, Math.max(0, capacity - 1)) : entries;
  const hiddenCount = entries.length - visible.length;

  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(date);

  return (
    <button
      type="button"
      data-calendar-date={toInputDateValue(date)}
      data-out-of-month={outOfMonth || undefined}
      aria-label={t('calendar:dayCellLabel', { date: dateLabel, count: tasks.length })}
      onClick={() => onOpen(date)}
      className="flex min-h-0 min-w-0 flex-col items-stretch overflow-hidden border-t border-border/60 px-px pb-px pt-0.5 text-left transition-colors hover:bg-accent/30 active:bg-accent/60 md:px-1 md:pb-1 md:pt-1"
    >
      {/* 非本月只弱化内容，分隔线保持连续 */}
      <span
        className={cn('flex min-h-0 flex-col gap-px md:gap-0.5', outOfMonth && 'opacity-40')}
      >
        <span className="flex h-[18px] shrink-0 items-center justify-center md:h-6">
          <span
            className={cn(
              'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] tabular-nums text-muted-foreground md:h-6 md:min-w-6 md:text-xs',
              todayCell && 'bg-primary font-semibold text-primary-foreground',
            )}
          >
            {date.getDate()}
          </span>
        </span>

        {visible.map((entry) => {
          if (entry.kind === 'event') {
            const { event } = entry.entry;
            return (
              <span
                key={`event:${event.id}`}
                data-calendar-event-chip
                className={cn(
                  CHIP_CLASS,
                  'border-l-2 bg-muted/60 text-foreground md:border-l-[3px]',
                  CALENDAR_COLOR_CLASS[event.color].border,
                )}
              >
                {event.title || t('common:empty')}
              </span>
            );
          }
          if (entry.kind === 'preview') {
            return (
              <Hint
                key={`preview:${entry.preview.sourceTaskId}`}
                label={t('task:repeatPreviewHint')}
              >
                <span
                  data-calendar-preview-chip
                  className={cn(
                    CHIP_CLASS,
                    'border border-dashed border-border text-muted-foreground',
                  )}
                >
                  {entry.preview.title || t('common:empty')}
                </span>
              </Hint>
            );
          }
          const task = entry.task;
          const completed = task.status === 'COMPLETED';
          const cancelled = task.status === 'CANCELLED';
          return (
            <span
              key={task.id}
              data-calendar-chip
              aria-selected={selectedIds.includes(task.id) || undefined}
              className={cn(
                CHIP_CLASS,
                'text-foreground',
                isDeadlineUrgent(task) ? 'bg-deadline/15' : 'bg-primary/10',
                (completed || cancelled) && 'bg-muted text-muted-foreground',
                cancelled && 'line-through',
                selectedIds.includes(task.id) && 'ring-1 ring-inset ring-primary',
              )}
            >
              {task.title || t('common:empty')}
            </span>
          );
        })}

        {hiddenCount > 0 && (
          <span className="block h-[14px] shrink-0 px-0.5 text-[10px] font-medium leading-[14px] text-muted-foreground md:h-5 md:px-1.5 md:text-xs md:leading-5">
            <span className="md:hidden">+{hiddenCount}</span>
            <span className="hidden md:inline">
              {t('calendar:overflowMore', { count: hiddenCount })}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}
