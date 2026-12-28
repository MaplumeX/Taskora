import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DragOverlay,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';

import type { TaskResponseDto } from '@taskora/shared';
import {
  buildMonthCells,
  buildWeekdayLabels,
  EMPTY_CALENDAR_DAY_BUCKET,
  toInputDateValue,
  type CalendarDayBucket,
  type DayCalendarEvent,
  type RepeatPreview,
  type WeekStartsOn,
} from '@taskora/api';

import type { SidebarDropPayload } from '@/components/layout/sidebarDrop';
import { cn } from '@/lib/utils';
import { DragOverlayCard, useDndSurface } from '../../lib/appDnd';
import { dragOverlayWrapperClass } from '../../lib/dnd';
import { useIsDesktop } from '../../lib/use-media-query';
import {
  CALENDAR_CHIP_CLASS,
  CALENDAR_DAY_DND_PREFIX,
  CALENDAR_TASK_DND_PREFIX,
  CalendarDayCell,
} from './CalendarDayCell';

interface CalendarMonthGridProps {
  anchor: Date;
  /** 按日期键分组的日历条目桶；未提供时回退到 tasksByDate。 */
  bucketsByDate?: Map<string, CalendarDayBucket>;
  /** 兼容仅传任务列表的调用方。 */
  tasksByDate?: Map<string, TaskResponseDto[]>;
  /** 下次预告（按日期键）。 */
  previewsByDate?: Map<string, RepeatPreview[]>;
  /** 日历订阅的日程（按日期键）。 */
  eventsByDate?: Map<string, DayCalendarEvent[]>;
  /** 是否启用任务依赖可选功能。 */
  depsEnabled?: boolean;
  weekStartsOn: WeekStartsOn;
  locale: string;
  /** 键盘 Selection 当前选中的任务 id（跨格共享）。 */
  selectedIds?: string[];
  /** 点击日格或具体任务色块：打开当天的完整列表（传入 taskId 时直接展开）。 */
  onOpenDay: (date: Date, expandTaskId?: string) => void;
  /** 桌面端把计划任务色块拖放到其他日期时回调。 */
  onRescheduleTask?: (task: TaskResponseDto, targetDateKey: string) => void;
}

/**
 * 日格内的纵向尺寸（与 CalendarDayCell 的 class 保持一致）：
 * 日期行高 + 上下内边距，色块高 + 间距。
 */
const CELL_METRICS = {
  narrow: { headerPx: 20, chipPitchPx: 15 },
  wide: { headerPx: 32, chipPitchPx: 22 },
} as const;
/** 测不到高度（测试环境 / 首帧）时的默认容量。 */
const DEFAULT_CAPACITY = 4;

/** 按网格实际高度计算每格可放的色块行数（6 行等高）。 */
function useCellCapacity(metrics: { headerPx: number; chipPitchPx: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(DEFAULT_CAPACITY);
  const { headerPx, chipPitchPx } = metrics;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const rowHeight = el.clientHeight / 6;
      if (rowHeight <= 0) return;
      setCapacity(Math.max(1, Math.floor((rowHeight - headerPx) / chipPitchPx)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [headerPx, chipPitchPx]);

  return { ref, capacity };
}

function isCalendarDndKey(id: string) {
  return id.startsWith(CALENDAR_TASK_DND_PREFIX) || id.startsWith(CALENDAR_DAY_DND_PREFIX);
}

interface CalendarDragState {
  task: TaskResponseDto;
  originDateKey: string;
}

/**
 * 月网格（Things 式克制风格）：细线分隔、格内浅底色块，每格可放条数按
 * 实际高度计算，点格子或色块经 onOpenDay 打开当天列表。桌面端支持把计划任务
 * 色块跨格拖拽改期或拖到侧边栏（ADR 2026-10-07-single-app-level-dnd-context）。
 */
export function CalendarMonthGrid({
  anchor,
  bucketsByDate,
  tasksByDate,
  previewsByDate,
  eventsByDate,
  depsEnabled = false,
  weekStartsOn,
  locale,
  selectedIds = [],
  onOpenDay,
  onRescheduleTask,
}: CalendarMonthGridProps) {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const draggableTasks = isDesktop && !!onRescheduleTask;
  const cells = useMemo(() => buildMonthCells(anchor, weekStartsOn), [anchor, weekStartsOn]);
  const weekdayLabels = useMemo(
    () => buildWeekdayLabels(locale, weekStartsOn),
    [locale, weekStartsOn],
  );
  const weekdayLabelsNarrow = useMemo(
    () => buildWeekdayLabels(locale, weekStartsOn, 'narrow'),
    [locale, weekStartsOn],
  );
  const { ref: gridRef, capacity } = useCellCapacity(
    isDesktop ? CELL_METRICS.wide : CELL_METRICS.narrow,
  );

  // Build quick lookup from taskId → { task, dateKey } across visible cells for DnD.
  const scheduledTaskIndex = useMemo(() => {
    const map = new Map<string, CalendarDragState>();
    for (const date of cells) {
      const key = toInputDateValue(date);
      const list = bucketsByDate
        ? (bucketsByDate.get(key)?.scheduledTasks ?? [])
        : (tasksByDate?.get(key) ?? []);
      for (const task of list) {
        map.set(task.id, { task, originDateKey: key });
      }
    }
    return map;
  }, [cells, bucketsByDate, tasksByDate]);

  const [drag, setDrag] = useState<CalendarDragState | null>(null);
  const [overDateKey, setOverDateKey] = useState<string | null>(null);
  const dragRef = useRef<CalendarDragState | null>(null);
  // Suppress synthetic click firing right after a cancelled/same-cell drag ends.
  const suppressClickRef = useRef(false);

  const findDragEntry = useCallback(
    (activeId: string): CalendarDragState | null => {
      if (!activeId.startsWith(CALENDAR_TASK_DND_PREFIX)) return null;
      const taskId = activeId.slice(CALENDAR_TASK_DND_PREFIX.length);
      return scheduledTaskIndex.get(taskId) ?? null;
    },
    [scheduledTaskIndex],
  );

  const collisionDetection = useCallback<CollisionDetection>((args) => {
    if (!args.pointerCoordinates) return [];
    const dayContainers = args.droppableContainers.filter((container) =>
      String(container.id).startsWith(CALENDAR_DAY_DND_PREFIX),
    );
    const liveRects = new Map(args.droppableRects);
    for (const container of dayContainers) {
      const rect = container.node?.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) liveRects.set(container.id, rect);
    }
    return pointerWithin({
      ...args,
      droppableContainers: dayContainers,
      droppableRects: liveRects,
    });
  }, []);

  const markDragEnded = () => {
    suppressClickRef.current = true;
    requestAnimationFrame(() => {
      suppressClickRef.current = false;
    });
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    const entry = findDragEntry(String(active.id));
    if (!entry) return;
    dragRef.current = entry;
    setDrag(entry);
    setOverDateKey(null);
  };

  const handleDragOver = ({ over }: DragOverEvent) => {
    const overId = over ? String(over.id) : null;
    if (overId && overId.startsWith(CALENDAR_DAY_DND_PREFIX)) {
      setOverDateKey(overId.slice(CALENDAR_DAY_DND_PREFIX.length));
    } else {
      setOverDateKey(null);
    }
  };

  const handleDragEnd = ({ over }: DragEndEvent) => {
    const current = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    setOverDateKey(null);
    markDragEnded();
    if (!current || !over) return;
    const overId = String(over.id);
    if (!overId.startsWith(CALENDAR_DAY_DND_PREFIX)) return;
    const targetDateKey = overId.slice(CALENDAR_DAY_DND_PREFIX.length);
    if (targetDateKey === current.originDateKey) return;
    onRescheduleTask?.(current.task, targetDateKey);
  };

  const handleDragCancel = () => {
    dragRef.current = null;
    setDrag(null);
    setOverDateKey(null);
    markDragEnded();
  };

  const sidebarPayload = (activeId: string): SidebarDropPayload | null => {
    const current = dragRef.current;
    if (current && activeId === `${CALENDAR_TASK_DND_PREFIX}${current.task.id}`) {
      return { kind: 'tasks', tasks: [current.task] };
    }
    const entry = findDragEntry(activeId);
    return entry ? { kind: 'tasks', tasks: [entry.task] } : null;
  };

  // Register with shared AppDndProvider so chips can reschedule across cells or drop on Sidebar.
  // See ADR 2026-10-07-single-app-level-dnd-context and ADR 2026-12-28-calendar-month-enhancements.
  const surface = useDndSurface({
    owns: isCalendarDndKey,
    collisionDetection,
    autoScroll: false,
    sidebarPayload,
    onDragStart: handleDragStart,
    onDragOver: handleDragOver,
    onDragEnd: handleDragEnd,
    onDragCancel: handleDragCancel,
  });

  const handleOpenDay = useCallback(
    (date: Date, expandTaskId?: string) => {
      if (suppressClickRef.current) return;
      if (expandTaskId !== undefined) onOpenDay(date, expandTaskId);
      else onOpenDay(date);
    },
    [onOpenDay],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7">
        {weekdayLabels.map((label, i) => (
          <span
            key={label}
            className="pb-1 text-center text-[11px] font-medium text-muted-foreground md:pb-1.5 md:text-meta"
          >
            <span className="md:hidden" aria-hidden>
              {weekdayLabelsNarrow[i]}
            </span>
            <span className="hidden md:inline">{label}</span>
          </span>
        ))}
      </div>
      <div
        ref={gridRef}
        aria-label={t('calendar:monthGridLabel')}
        className="grid min-h-0 flex-1 grid-cols-7 grid-rows-[repeat(6,minmax(72px,1fr))] border-b border-border/60 md:grid-rows-[repeat(6,minmax(96px,1fr))]"
      >
        {cells.map((date) => {
          const key = toInputDateValue(date);
          const bucket = bucketsByDate?.get(key) ?? EMPTY_CALENDAR_DAY_BUCKET;
          const tasks = bucketsByDate ? bucket.scheduledTasks : (tasksByDate?.get(key) ?? []);
          const dropTargetActive =
            !!drag && overDateKey === key && drag.originDateKey !== key;
          return (
            <CalendarDayCell
              key={date.toISOString()}
              date={date}
              tasks={tasks}
              projects={bucket.scheduledProjects}
              deadlineProjects={bucket.deadlineProjects}
              deadlineTasks={bucket.deadlineTasks}
              previews={previewsByDate?.get(key)}
              events={eventsByDate?.get(key)}
              depsEnabled={depsEnabled}
              draggableTasks={draggableTasks}
              draggingTaskId={drag?.task.id ?? null}
              dropTargetActive={dropTargetActive}
              capacity={capacity}
              outOfMonth={date.getMonth() !== anchor.getMonth()}
              selectedIds={selectedIds}
              onOpen={handleOpenDay}
            />
          );
        })}
      </div>
      {surface.overlayActive && (
        <DragOverlay className={dragOverlayWrapperClass} dropAnimation={surface.dropAnimation}>
          {drag && (
            <DragOverlayCard className="bg-card p-1">
              <span className={cn(CALENDAR_CHIP_CLASS, 'bg-primary/10 text-foreground')}>
                <span className="min-w-0 flex-1 truncate">
                  {drag.task.title || t('common:empty')}
                </span>
              </span>
            </DragOverlayCard>
          )}
        </DragOverlay>
      )}
    </div>
  );
}
