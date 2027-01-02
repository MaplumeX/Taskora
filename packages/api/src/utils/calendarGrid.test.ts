import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';
import type {
  FeedItem,
  ProjectFeedItem,
  ProjectResponseDto,
  TaskFeedItem,
  TaskResponseDto,
} from '@taskora/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toDateKey } from './date';
import {
  addCalendarDaysLocal,
  addMonths,
  buildMonthCells,
  buildWeekCells,
  buildWeekdayLabels,
  EMPTY_CALENDAR_DAY_BUCKET,
  groupByScheduledDate,
  groupCalendarDayBuckets,
  resolveCalendarDayIndicators,
} from './calendarGrid';
import type { DayCalendarEvent } from './calendarEvents';

function localNoonIso(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 12).toISOString();
}

function task(id: string, scheduledDate: string | null): TaskResponseDto {
  return {
    id,
    title: id,
    notes: null,
    scheduledDate,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [],
    subtasks: [],
    createdAt: '2026-08-30T00:00:00.000Z',
    updatedAt: '2026-08-30T00:00:00.000Z',
  };
}

describe('addMonths', () => {
  it('does not skip short months when navigating from a 31st', () => {
    // Jan 31 + 1 month must land in February, not March 3
    const next = addMonths(new Date(2026, 0, 31), 1);
    expect(next.getMonth()).toBe(1); // February
    expect(next.getFullYear()).toBe(2026);
  });

  it('wraps across year boundaries in both directions', () => {
    expect(addMonths(new Date(2026, 11, 31), 1).getFullYear()).toBe(2027);
    expect(addMonths(new Date(2026, 0, 15), -1).getFullYear()).toBe(2025);
    expect(addMonths(new Date(2026, 0, 15), -1).getMonth()).toBe(11);
  });

  it('normalizes the day to the 1st (safe in-month anchor)', () => {
    expect(addMonths(new Date(2026, 7, 30), 1).getDate()).toBe(1);
    expect(addMonths(new Date(2026, 7, 30), -1).getMonth()).toBe(6);
  });
});

describe('buildMonthCells', () => {
  it('returns exactly 42 cells', () => {
    expect(buildMonthCells(new Date(2026, 7, 15))).toHaveLength(42);
  });

  it('starts on the configured week start (Monday default)', () => {
    // 2026-08-01 is a Saturday → grid starts Monday 2026-07-27
    const cells = buildMonthCells(new Date(2026, 7, 15));
    expect(cells[0].getFullYear()).toBe(2026);
    expect(cells[0].getMonth()).toBe(6); // July
    expect(cells[0].getDate()).toBe(27);
    expect(cells[0].getDay()).toBe(1); // Monday
  });

  it('ends on a Sunday and covers the full anchor month', () => {
    const cells = buildMonthCells(new Date(2026, 7, 15));
    const last = cells[cells.length - 1];
    expect(last.getDay()).toBe(0); // Sunday
    expect(last.getFullYear()).toBe(2026);
    expect(last.getMonth()).toBe(8); // September
    expect(last.getDate()).toBe(6);
    // every day of August appears
    for (let day = 1; day <= 31; day++) {
      expect(cells.some((c) => c.getMonth() === 7 && c.getDate() === day)).toBe(true);
    }
  });

  it('supports Sunday week start', () => {
    // 2026-08-01 is a Saturday → Sunday-start grid begins 2026-08-02? No:
    // Sunday start means grid begins on the Sunday on/before Aug 1 → 2026-07-26
    const cells = buildMonthCells(new Date(2026, 7, 15), 0);
    expect(cells[0].getDay()).toBe(0);
    expect(cells[0].getDate()).toBe(26);
    expect(cells[0].getMonth()).toBe(6);
  });

  it('cells are consecutive days', () => {
    const cells = buildMonthCells(new Date(2025, 1, 10));
    for (let i = 1; i < cells.length; i++) {
      const diff = (cells[i].getTime() - cells[i - 1].getTime()) / 86_400_000;
      expect(diff).toBe(1);
    }
  });
});

describe('groupByScheduledDate', () => {
  // 固定「今天」为 2026-09-25（周五），使「过去日期不归入今天」的行为可断言。
  // 日期 key 一律经 toDateKey 推导（月份参数按人类惯例 1-12），避免手工
  // 写 key 与 JS Date 的 0 基月份错位。
  const todayKey = () => toDateKey(new Date());

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 25, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function localNoonKey(year: number, month: number, day: number): string {
    return toDateKey(new Date(year, month - 1, day, 12));
  }

  it('groups tasks by local-date key of scheduledDate', () => {
    const map = groupByScheduledDate([
      task('a', localNoonIso(2026, 9, 30)),
      task('b', localNoonIso(2026, 9, 30)),
      task('c', localNoonIso(2026, 10, 1)),
    ]);
    expect(map.get(localNoonKey(2026, 9, 30))?.map((t) => t.id)).toEqual(['a', 'b']);
    expect(map.get(localNoonKey(2026, 10, 1))?.map((t) => t.id)).toEqual(['c']);
    expect(map.size).toBe(2);
  });

  it('keeps keys stable regardless of scheduledDate time-of-day (local date)', () => {
    // 23:00 local on the 30th — must still key to the 30th, not roll to UTC 31st
    const lateEvening = new Date(2026, 8, 30, 23, 30).toISOString();
    const map = groupByScheduledDate([task('late', lateEvening)]);
    expect(map.has(toDateKey(new Date(2026, 8, 30, 23, 30)))).toBe(true);
  });

  it('skips tasks without scheduledDate', () => {
    const map = groupByScheduledDate([task('a', null), task('b', localNoonIso(2026, 9, 30))]);
    expect(map.size).toBe(1);
    expect(map.has(localNoonKey(2026, 9, 30))).toBe(true);
  });

  it('keeps past dates on their own day instead of rolling into today', () => {
    const map = groupByScheduledDate([
      task('yesterday', localNoonIso(2026, 9, 24)),
      task('lastWeek', localNoonIso(2026, 9, 18)),
      task('today', localNoonIso(2026, 9, 25)),
    ]);
    expect(map.get(todayKey())?.map((t) => t.id)).toEqual(['today']);
    expect(map.get(localNoonKey(2026, 9, 24))?.map((t) => t.id)).toEqual(['yesterday']);
    expect(map.get(localNoonKey(2026, 9, 18))?.map((t) => t.id)).toEqual(['lastWeek']);
  });

  it('returns empty map for empty input', () => {
    expect(groupByScheduledDate([]).size).toBe(0);
  });
});

describe('buildWeekdayLabels', () => {
  it('starts with Monday label by default', () => {
    const zh = buildWeekdayLabels('zh-CN');
    expect(zh).toHaveLength(7);
    // second label should be Tuesday's
    const en = buildWeekdayLabels('en-US');
    expect(en).toHaveLength(7);
    // Labels for en-US short weekdays; order is weekStart..weekStart+6
    const monday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(
      new Date(2024, 0, 8),
    );
    expect(en[0]).toBe(monday);
  });

  it('starts with Sunday label when weekStartsOn=0', () => {
    const en = buildWeekdayLabels('en-US', 0);
    const sunday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(
      new Date(2024, 0, 7),
    );
    expect(en[0]).toBe(sunday);
  });

  it('yields single-letter labels with narrow style', () => {
    const en = buildWeekdayLabels('en-US', 1, 'narrow');
    const monday = new Intl.DateTimeFormat('en-US', { weekday: 'narrow' }).format(
      new Date(2024, 0, 8),
    );
    expect(en[0]).toBe(monday);
    expect(en).toHaveLength(7);
  });
});

function project(
  id: string,
  scheduledDate: string | null,
  status = ProjectStatus.ACTIVE,
  dueDate: string | null = null,
): ProjectResponseDto {
  return {
    id,
    title: id,
    notes: null,
    status,
    completedAt: status === ProjectStatus.COMPLETED ? '2026-09-10T00:00:00.000Z' : null,
    trashedAt: null,
    scheduledDate,
    start: Start.ANYTIME,
    dueDate,
    repeatRule: null,
    repeatSourceId: null,
    areaId: null,
    headingId: null,
    position: 'a0',
    hideLaterItems: false,
    hideBlockedItems: false,
    tags: [],
    taskTotalCount: 2,
    taskCompletedCount: 1,
    createdAt: '2026-08-30T00:00:00.000Z',
    updatedAt: '2026-08-30T00:00:00.000Z',
  };
}

function deadlineTask(
  id: string,
  dueDate: string,
  scheduledDate: string | null = null,
): TaskFeedItem {
  return {
    ...task(id, scheduledDate),
    tags: [],
    type: 'task',
    dueDate,
  };
}

function deadlineProject(
  id: string,
  dueDate: string,
  scheduledDate: string | null = null,
): ProjectFeedItem {
  return {
    ...project(id, scheduledDate, ProjectStatus.ACTIVE, dueDate),
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    tags: [],
    type: 'project',
  };
}

describe('groupCalendarDayBuckets', () => {
  it('sorts active tasks and projects ahead of settled items while preserving relative order', () => {
    const day = localNoonIso(2026, 9, 10);
    const key = toDateKey(day);
    const buckets = groupCalendarDayBuckets({
      tasks: [
        { ...task('done-1', day), status: TaskStatus.COMPLETED },
        task('active-1', day),
        { ...task('cancel-1', day), status: TaskStatus.CANCELLED },
        task('active-2', day),
      ],
      projects: [
        project('proj-done', day, ProjectStatus.COMPLETED),
        project('proj-active', day, ProjectStatus.ACTIVE),
      ],
    });

    const bucket = buckets.get(key)!;
    expect(bucket.scheduledTasks.map((t) => t.id)).toEqual([
      'active-1',
      'active-2',
      'done-1',
      'cancel-1',
    ]);
    expect(bucket.scheduledProjects.map((p) => p.id)).toEqual(['proj-active', 'proj-done']);
  });

  it('omits settled tasks and projects when hideSettled is true', () => {
    const day = localNoonIso(2026, 9, 10);
    const key = toDateKey(day);
    const buckets = groupCalendarDayBuckets({
      tasks: [
        { ...task('done', day), status: TaskStatus.COMPLETED },
        { ...task('cancelled', day), status: TaskStatus.CANCELLED },
        task('active', day),
      ],
      projects: [
        project('proj-done', day, ProjectStatus.COMPLETED),
        project('proj-active', day, ProjectStatus.ACTIVE),
      ],
      hideSettled: true,
    });

    const bucket = buckets.get(key)!;
    expect(bucket.scheduledTasks.map((t) => t.id)).toEqual(['active']);
    expect(bucket.scheduledProjects.map((p) => p.id)).toEqual(['proj-active']);
  });

  it('places unscheduled and cross-day deadlines on dueDate and deduplicates same-day entries', () => {
    const schedDay = localNoonIso(2026, 9, 10);
    const dueDay = localNoonIso(2026, 9, 15);
    const schedKey = toDateKey(schedDay);
    const dueKey = toDateKey(dueDay);

    const sameDayTask = { ...task('same-day', schedDay), dueDate: schedDay };
    const crossDayTask = { ...task('cross-day', schedDay), dueDate: dueDay };
    const deadlineItems: FeedItem[] = [
      deadlineTask('same-day', schedDay, schedDay),
      deadlineTask('cross-day', dueDay, schedDay),
      deadlineTask('only-deadline', dueDay, null),
      deadlineProject('proj-same-day', schedDay, schedDay),
      deadlineProject('proj-only-deadline', dueDay, null),
    ];

    const buckets = groupCalendarDayBuckets({
      tasks: [sameDayTask, crossDayTask],
      projects: [project('proj-same-day', schedDay, ProjectStatus.ACTIVE, schedDay)],
      deadlineItems,
    });

    expect(buckets.get(schedKey)?.scheduledTasks.map((t) => t.id)).toEqual([
      'same-day',
      'cross-day',
    ]);
    expect(buckets.get(schedKey)?.deadlineTasks).toEqual([]);
    expect(buckets.get(schedKey)?.scheduledProjects.map((p) => p.id)).toEqual(['proj-same-day']);
    expect(buckets.get(schedKey)?.deadlineProjects).toEqual([]);

    expect(buckets.get(dueKey)?.deadlineTasks.map((t) => t.id)).toEqual([
      'cross-day',
      'only-deadline',
    ]);
    expect(buckets.get(dueKey)?.deadlineProjects.map((p) => p.id)).toEqual([
      'proj-only-deadline',
    ]);
  });
});

describe('addCalendarDaysLocal & buildWeekCells', () => {
  it('shifts dates safely across month and year boundaries', () => {
    const next = addCalendarDaysLocal(new Date(2026, 11, 30), 3);
    expect(next.getFullYear()).toBe(2027);
    expect(next.getMonth()).toBe(0);
    expect(next.getDate()).toBe(2);

    const prev = addCalendarDaysLocal(new Date(2026, 2, 1), -1);
    expect(prev.getMonth()).toBe(1);
    expect(prev.getDate()).toBe(28);
  });

  it('returns the 7 days of the week containing the selected date (Monday & Sunday starts)', () => {
    // 2026-12-31 is Thursday
    const monWeek = buildWeekCells(new Date(2026, 11, 31), 1);
    expect(monWeek).toHaveLength(7);
    expect(toDateKey(monWeek[0])).toBe('2026-12-28');
    expect(toDateKey(monWeek[6])).toBe('2027-01-03');

    const sunWeek = buildWeekCells(new Date(2026, 11, 31), 0);
    expect(sunWeek).toHaveLength(7);
    expect(toDateKey(sunWeek[0])).toBe('2026-12-27');
    expect(toDateKey(sunWeek[6])).toBe('2027-01-02');
  });
});

function calendarEvent(id: string, color: DayCalendarEvent['event']['color']): DayCalendarEvent {
  return {
    event: {
      id,
      subscriptionId: `sub-${color}`,
      color,
      title: id,
      location: null,
      allDay: true,
      start: '2026-12-25',
      end: '2026-12-25',
    },
    dateKey: '2026-12-25',
    allDay: true,
    startTime: null,
    endTime: null,
    endsAt: 0,
  };
}

describe('resolveCalendarDayIndicators', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 20, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('prioritizes deadline → scheduled → deduplicated event colors and caps at 3', () => {
    const day = localNoonIso(2026, 12, 25);
    const key = toDateKey(day);
    const buckets = groupCalendarDayBuckets({
      tasks: [task('active-1', day)],
      deadlineItems: [deadlineTask('due-1', day, null)],
    });

    const dots = resolveCalendarDayIndicators({
      dateKey: key,
      bucket: buckets.get(key)!,
      events: [calendarEvent('e1', 'green'), calendarEvent('e2', 'orange')],
    });
    expect(dots).toEqual([
      { kind: 'deadline' },
      { kind: 'scheduled' },
      { kind: 'event', color: 'green' },
    ]);
  });

  it('deduplicates subscription event colors up to 3 when no tasks or deadlines exist', () => {
    const dots = resolveCalendarDayIndicators({
      dateKey: '2026-12-25',
      bucket: EMPTY_CALENDAR_DAY_BUCKET,
      events: [
        calendarEvent('e1', 'blue'),
        calendarEvent('e2', 'blue'),
        calendarEvent('e3', 'purple'),
        calendarEvent('e4', 'teal'),
        calendarEvent('e5', 'orange'),
      ],
    });
    expect(dots).toEqual([
      { kind: 'event', color: 'blue' },
      { kind: 'event', color: 'purple' },
      { kind: 'event', color: 'teal' },
    ]);
  });

  it('marks same-day deadline on a scheduled task with both deadline and scheduled indicators', () => {
    const day = localNoonIso(2026, 12, 25);
    const key = toDateKey(day);
    const buckets = groupCalendarDayBuckets({
      tasks: [{ ...task('same-day', day), dueDate: day }],
    });

    expect(
      resolveCalendarDayIndicators({ dateKey: key, bucket: buckets.get(key)! }),
    ).toEqual([{ kind: 'deadline' }, { kind: 'scheduled' }]);
  });

  it('falls back to a single muted indicator only for settled items or repeat previews', () => {
    const day = localNoonIso(2026, 12, 25);
    const key = toDateKey(day);
    const settledBuckets = groupCalendarDayBuckets({
      tasks: [{ ...task('done', day), status: TaskStatus.COMPLETED }],
    });

    expect(
      resolveCalendarDayIndicators({ dateKey: key, bucket: settledBuckets.get(key)! }),
    ).toEqual([{ kind: 'muted' }]);

    expect(
      resolveCalendarDayIndicators({
        dateKey: key,
        bucket: EMPTY_CALENDAR_DAY_BUCKET,
        previews: [
          { sourceTaskId: 'rep-1', title: 'Weekly', dateKey: key, projectId: null, areaId: null },
        ],
      }),
    ).toEqual([{ kind: 'muted' }]);

    expect(
      resolveCalendarDayIndicators({ dateKey: key, bucket: EMPTY_CALENDAR_DAY_BUCKET }),
    ).toEqual([]);
  });
});
