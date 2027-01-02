import type { RepeatPreview } from '@taskora/engine';
import type {
  CalendarColor,
  FeedItem,
  ProjectFeedItem,
  ProjectResponseDto,
  TaskFeedItem,
  TaskResponseDto,
} from '@taskora/shared';

import type { DayCalendarEvent } from '@/utils/calendarEvents';
import { isOverdue, isToday, parseCalendarDate, toDateKey } from '@/utils/date';

/** Week start index (0=Sunday, 1=Monday) from the user preference store value. */
export type WeekStartsOn = 0 | 1;

export interface CalendarDayBucket {
  /** 按 Scheduled Date 归格的项目（活跃在前、已了结在后）。 */
  scheduledProjects: ProjectResponseDto[];
  /** 按 Scheduled Date 归格的任务（活跃在前、已了结在后）。 */
  scheduledTasks: TaskResponseDto[];
  /** 仅按 Deadline 落格的活跃项目（排除同日已有 Scheduled Date 的项目）。 */
  deadlineProjects: ProjectFeedItem[];
  /** 仅按 Deadline 落格的活跃任务（排除同日已有 Scheduled Date 的任务）。 */
  deadlineTasks: TaskFeedItem[];
}

export interface GroupCalendarDayBucketsOptions {
  tasks: readonly TaskResponseDto[];
  projects?: readonly ProjectResponseDto[];
  deadlineItems?: readonly FeedItem[];
  hideSettled?: boolean;
}

export const EMPTY_CALENDAR_DAY_BUCKET: CalendarDayBucket = Object.freeze({
  scheduledProjects: [],
  scheduledTasks: [],
  deadlineProjects: [],
  deadlineTasks: [],
}) as CalendarDayBucket;

/**
 * Build the 6×7 = 42 cells of a month grid anchored on `anchor`'s month.
 * Cells may include trailing/leading days of adjacent months.
 */
export function buildMonthCells(anchor: Date, weekStartsOn: WeekStartsOn = 1): Date[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const shift = (firstOfMonth.getDay() - weekStartsOn + 7) % 7;
  const start = new Date(firstOfMonth);
  start.setDate(start.getDate() - shift);

  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push(d);
  }
  return cells;
}

/**
 * Shift `anchor` by `direction` months, clamped to a safe in-month day.
 * Using the 1st of the resulting month avoids the native `setMonth`
 * overflow (e.g. Jan 31 + 1 month → Mar 3, skipping February).
 */
export function addMonths(anchor: Date, direction: number): Date {
  const targetMonth = anchor.getMonth() + direction;
  return new Date(anchor.getFullYear(), targetMonth, 1);
}

/**
 * Group tasks by their local-date `scheduledDate` key (`yyyy-MM-dd`).
 * Tasks without a `scheduledDate` are skipped.
 *
 * 日历按原计划日期归格：「日期已过按今天对待」只作用于 Today 视图的归属，
 * 不把过去的任务搬进今天的格子。
 */
export function groupByScheduledDate(tasks: TaskResponseDto[]): Map<string, TaskResponseDto[]> {
  const map = new Map<string, TaskResponseDto[]>();
  for (const task of tasks) {
    if (!task.scheduledDate) continue;
    const key = toDateKey(task.scheduledDate);
    const list = map.get(key);
    if (list) {
      list.push(task);
    } else {
      map.set(key, [task]);
    }
  }
  return map;
}

function getOrCreateBucket(map: Map<string, CalendarDayBucket>, key: string): CalendarDayBucket {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = {
      scheduledProjects: [],
      scheduledTasks: [],
      deadlineProjects: [],
      deadlineTasks: [],
    };
    map.set(key, bucket);
  }
  return bucket;
}

// Active items must sort ahead of settled items and same-day dueDate/scheduledDate entries
// must deduplicate, otherwise completed history crowds out active work or doubles chips.
// See ADR 2026-12-28-calendar-month-enhancements.
export function groupCalendarDayBuckets({
  tasks,
  projects = [],
  deadlineItems = [],
  hideSettled = false,
}: GroupCalendarDayBucketsOptions): Map<string, CalendarDayBucket> {
  const map = new Map<string, CalendarDayBucket>();
  const settledProjectsByDate = new Map<string, ProjectResponseDto[]>();
  const settledTasksByDate = new Map<string, TaskResponseDto[]>();
  const scheduledProjectIdsByDate = new Map<string, Set<string>>();
  const scheduledTaskIdsByDate = new Map<string, Set<string>>();

  for (const project of projects) {
    if (!project.scheduledDate) continue;
    const settled = project.status !== 'ACTIVE';
    if (hideSettled && settled) continue;
    const key = toDateKey(project.scheduledDate);
    let ids = scheduledProjectIdsByDate.get(key);
    if (!ids) {
      ids = new Set();
      scheduledProjectIdsByDate.set(key, ids);
    }
    ids.add(project.id);
    if (settled) {
      const list = settledProjectsByDate.get(key);
      if (list) list.push(project);
      else settledProjectsByDate.set(key, [project]);
    } else {
      getOrCreateBucket(map, key).scheduledProjects.push(project);
    }
  }

  for (const task of tasks) {
    if (!task.scheduledDate) continue;
    const settled = task.status !== 'ACTIVE';
    if (hideSettled && settled) continue;
    const key = toDateKey(task.scheduledDate);
    let ids = scheduledTaskIdsByDate.get(key);
    if (!ids) {
      ids = new Set();
      scheduledTaskIdsByDate.set(key, ids);
    }
    ids.add(task.id);
    if (settled) {
      const list = settledTasksByDate.get(key);
      if (list) list.push(task);
      else settledTasksByDate.set(key, [task]);
    } else {
      getOrCreateBucket(map, key).scheduledTasks.push(task);
    }
  }

  for (const [key, list] of settledProjectsByDate) {
    getOrCreateBucket(map, key).scheduledProjects.push(...list);
  }
  for (const [key, list] of settledTasksByDate) {
    getOrCreateBucket(map, key).scheduledTasks.push(...list);
  }

  for (const item of deadlineItems) {
    if (!item.dueDate || item.status !== 'ACTIVE') continue;
    const dueKey = toDateKey(item.dueDate);
    if (item.scheduledDate && toDateKey(item.scheduledDate) === dueKey) continue;
    if (item.type === 'project') {
      if (scheduledProjectIdsByDate.get(dueKey)?.has(item.id)) continue;
      getOrCreateBucket(map, dueKey).deadlineProjects.push(item);
    } else {
      if (scheduledTaskIdsByDate.get(dueKey)?.has(item.id)) continue;
      getOrCreateBucket(map, dueKey).deadlineTasks.push(item);
    }
  }

  return map;
}

/**
 * Shift a local calendar `Date` by `delta` days without mutating the input.
 */
export function addCalendarDaysLocal(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

/**
 * Build the 7 local calendar `Date` cells for the week containing `date`,
 * starting on `weekStartsOn`.
 */
export function buildWeekCells(date: Date, weekStartsOn: WeekStartsOn = 1): Date[] {
  const shift = (date.getDay() - weekStartsOn + 7) % 7;
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - shift);
  const cells: Date[] = [];
  for (let i = 0; i < 7; i++) {
    cells.push(addCalendarDaysLocal(start, i));
  }
  return cells;
}

/**
 * Semantic dot indicator for compact mobile calendar cells (max 3 per day).
 * Red is strictly reserved for `deadline`; active work uses `scheduled`;
 * subscription events preserve their calendar color; settled/preview-only days
 * fall back to a single muted dot.
 */
export type CalendarDayIndicator =
  | { kind: 'deadline' }
  | { kind: 'scheduled' }
  | { kind: 'event'; color: CalendarColor }
  | { kind: 'muted' };

export const MAX_CALENDAR_DAY_INDICATORS = 3;

function hasDeadlineSignalForDate(
  items: readonly { status: string; dueDate?: string | null }[],
  dateKey: string,
): boolean {
  for (const item of items) {
    if (item.status !== 'ACTIVE' || !item.dueDate) continue;
    if (toDateKey(item.dueDate) === dateKey) return true;
    const due = parseCalendarDate(item.dueDate);
    if (isOverdue(due) || isToday(due)) return true;
  }
  return false;
}

// Strict priority order (deadline → scheduled → event → muted) and max-3 cap keep
// mobile cells scannable without letting events or history hide red Deadline signals.
// See ADR 2026-12-31-mobile-calendar-split-view.
export function resolveCalendarDayIndicators(options: {
  dateKey: string;
  bucket: CalendarDayBucket;
  events?: readonly DayCalendarEvent[];
  previews?: readonly RepeatPreview[];
}): CalendarDayIndicator[] {
  const { dateKey, bucket, events = [], previews = [] } = options;
  const out: CalendarDayIndicator[] = [];

  const hasActiveScheduled =
    bucket.scheduledProjects.some((project) => project.status === 'ACTIVE') ||
    bucket.scheduledTasks.some((task) => task.status === 'ACTIVE');

  const hasDeadline =
    bucket.deadlineProjects.length > 0 ||
    bucket.deadlineTasks.length > 0 ||
    hasDeadlineSignalForDate(bucket.scheduledProjects, dateKey) ||
    hasDeadlineSignalForDate(bucket.scheduledTasks, dateKey);

  if (hasDeadline) out.push({ kind: 'deadline' });
  if (hasActiveScheduled) out.push({ kind: 'scheduled' });

  if (events.length > 0 && out.length < MAX_CALENDAR_DAY_INDICATORS) {
    const seenColors = new Set<CalendarColor>();
    for (const entry of events) {
      if (seenColors.has(entry.event.color)) continue;
      seenColors.add(entry.event.color);
      out.push({ kind: 'event', color: entry.event.color });
      if (out.length >= MAX_CALENDAR_DAY_INDICATORS) break;
    }
  }

  if (out.length === 0) {
    const hasSettledOrPreview =
      bucket.scheduledProjects.length > 0 ||
      bucket.scheduledTasks.length > 0 ||
      previews.length > 0;
    if (hasSettledOrPreview) out.push({ kind: 'muted' });
  }

  return out;
}

/**
 * Short weekday labels (7 entries) starting at `weekStartsOn`, formatted by `locale`.
 * `narrow` yields the single-letter form (一/T/M) for compact mobile grids.
 */
export function buildWeekdayLabels(
  locale: string,
  weekStartsOn: WeekStartsOn = 1,
  style: 'short' | 'narrow' = 'short',
): string[] {
  // 2024-01-07 is a Sunday; use it to get one of each weekday deterministically.
  const sunday = new Date(2024, 0, 7);
  const formatter = new Intl.DateTimeFormat(locale, { weekday: style });
  const labels: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + weekStartsOn + i);
    labels.push(formatter.format(d));
  }
  return labels;
}
