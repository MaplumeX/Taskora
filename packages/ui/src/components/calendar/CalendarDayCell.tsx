import { useDraggable, useDroppable } from '@dnd-kit/core';
import { Flag, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  isTaskBlocked,
  type ProjectFeedItem,
  type ProjectResponseDto,
  type TaskFeedItem,
  type TaskResponseDto,
} from '@taskora/shared';

import { ProjectProgressPie } from '@/components/project/ProjectProgressRing';
import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import {
  i18n,
  isOverdue,
  isToday,
  parseCalendarDate,
  toDateKey,
  toInputDateValue,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';
import { CALENDAR_COLOR_CLASS } from './calendarColors';

/** 月历格内拖拽源与落点的唯一前缀（共享 DndContext 认领，ADR 2026-10-07-single-app-level-dnd-context）。 */
export const CALENDAR_TASK_DND_PREFIX = 'cal-task:';
export const CALENDAR_DAY_DND_PREFIX = 'cal-day:';

export function calendarTaskDndId(taskId: string) {
  return `${CALENDAR_TASK_DND_PREFIX}${taskId}`;
}

export function calendarDayDndId(dateKey: string) {
  return `${CALENDAR_DAY_DND_PREFIX}${dateKey}`;
}

export interface CalendarDayCellProps {
  date: Date;
  /** 按 Scheduled Date 归格的任务（活跃在前、已了结在后）。 */
  tasks: TaskResponseDto[];
  /** 按 Scheduled Date 归格的项目（活跃在前、已了结在后）。 */
  projects?: ProjectResponseDto[];
  /** 仅按 Deadline 落格的活跃项目（非同日计划项目）。 */
  deadlineProjects?: ProjectFeedItem[];
  /** 仅按 Deadline 落格的活跃任务（非同日计划任务）。 */
  deadlineTasks?: TaskFeedItem[];
  /** 下次预告：虚线弱化色块排在所有真实条目之后，占格位但不计入条目数。 */
  previews?: RepeatPreview[];
  /** 日历订阅的日程：内嵌圆角短色条的色块，排在任务之前。 */
  events?: DayCalendarEvent[];
  /** 是否启用任务依赖可选功能（控制被阻塞任务弱化与锁标）。 */
  depsEnabled?: boolean;
  /** 是否允许桌面端拖拽计划任务色块跨日改期。 */
  draggableTasks?: boolean;
  /** 当前正在拖动的任务 id（用于在源格弱化占位）。 */
  draggingTaskId?: string | null;
  /** 当前是否被拖拽悬停作为改期落点。 */
  dropTargetActive?: boolean;
  /** 格内最多可放的色块行数（含「+N」行）。 */
  capacity: number;
  outOfMonth?: boolean;
  /** 移动端原地展开态下，当前是否就是被选中的那一天（整格淡蓝高亮 + 蓝底日期圆圈）。 */
  selectedDay?: boolean;
  /** 移动端原地展开态下，是否正有其他日期被选中（此时「今天」改用蓝圈弱化，避免与选中日双实心蓝球）。 */
  demoteTodayFill?: boolean;
  /** 是否允许直接点击格内任务色块展开编辑（桌面端开启；移动端关闭，点格内任意处统一视作点选该日）。 */
  interactiveChips?: boolean;
  /** 隐藏格内色块（用于移动端底部探出周，仅保留干净日期数字，避免色块被底边腰斩）。 */
  hideChips?: boolean;
  /** 去除单元格顶边线（用于留驻周行与探出周，避免与圆角选中卡或夹层顶边叠线）。 */
  borderless?: boolean;
  /** 键盘 Selection 当前选中的任务 id（色块描边高亮）。 */
  selectedIds?: string[];
  /** 点击日格或具体任务色块：传入 taskId 时在当天面板中直接展开该任务。 */
  onOpen: (date: Date, expandTaskId?: string) => void;
}

/** 色块外形（各类条目共用）；尺寸需与 CalendarMonthGrid 的容量常量一致。 */
export const CALENDAR_CHIP_CLASS =
  'flex h-[14px] w-full shrink-0 items-center gap-1 overflow-hidden rounded-[4px] px-1 text-left text-[10px] leading-[14px] md:h-5 md:rounded md:px-1.5 md:text-xs md:leading-5';

const CHIP_TEXT_CLASS = 'min-w-0 flex-1 truncate';

/** 截止日期 ≤ 今天（到期 / 逾期）的未了结条目：红色语义只属于 Deadline。 */
function isDeadlineUrgent(dueDate: string | null | undefined, active: boolean): boolean {
  if (!dueDate || !active) return false;
  const due = parseCalendarDate(dueDate);
  return isOverdue(due) || isToday(due);
}

function isSameDayDeadline(
  dueDate: string | null | undefined,
  dateKey: string,
  active: boolean,
): boolean {
  if (!dueDate || !active) return false;
  return toDateKey(dueDate) === dateKey;
}

/** 仅桌面端计划任务色块挂载 useDraggable；Deadline / Event / Project / Preview 不可拖。 */
function CalendarScheduledTaskChip({
  task,
  date,
  dateKey,
  depsEnabled,
  draggable,
  dragging,
  selected,
  interactive,
  onOpen,
}: {
  task: TaskResponseDto;
  date: Date;
  dateKey: string;
  depsEnabled: boolean;
  draggable: boolean;
  dragging: boolean;
  selected: boolean;
  interactive: boolean;
  onOpen: (date: Date, expandTaskId?: string) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: calendarTaskDndId(task.id),
    disabled: !draggable,
  });

  const active = task.status === 'ACTIVE';
  const completed = task.status === 'COMPLETED';
  const cancelled = task.status === 'CANCELLED';
  const blocked = depsEnabled && active && isTaskBlocked(task);
  const sameDayDue = isSameDayDeadline(task.dueDate, dateKey, active);
  const urgentDue = isDeadlineUrgent(task.dueDate, active);

  const chipClassName = cn(
    CALENDAR_CHIP_CLASS,
    interactive &&
      'cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
    active && !blocked && 'text-foreground',
    active && !blocked && (urgentDue || sameDayDue)
      ? cn('bg-deadline/15', interactive && 'hover:bg-deadline/20')
      : active && !blocked
        ? cn('bg-primary/10', interactive && 'hover:bg-primary/15')
        : undefined,
    blocked && cn('bg-muted/70 text-muted-foreground', interactive && 'hover:bg-muted'),
    (completed || cancelled) &&
      cn('bg-muted text-muted-foreground', interactive && 'hover:bg-muted/80'),
    cancelled && 'line-through',
    selected && 'ring-1 ring-inset ring-primary',
    (dragging || isDragging) && 'opacity-35',
  );

  const content = (
    <>
      {blocked && (
        <Lock
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 text-muted-foreground max-md:h-2 max-md:w-2"
        />
      )}
      {sameDayDue && !blocked && (
        <Flag
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 text-deadline max-md:h-2 max-md:w-2"
        />
      )}
      <span className={CHIP_TEXT_CLASS}>{task.title || t('common:empty')}</span>
    </>
  );

  if (!interactive) {
    return (
      <span
        data-calendar-chip={task.id}
        data-calendar-blocked={blocked || undefined}
        className={chipClassName}
      >
        {content}
      </span>
    );
  }

  return (
    <button
      ref={setNodeRef}
      type="button"
      data-calendar-chip={task.id}
      data-calendar-draggable={draggable ? 'true' : undefined}
      data-calendar-blocked={blocked || undefined}
      aria-selected={selected || undefined}
      {...(draggable ? attributes : undefined)}
      {...(draggable ? listeners : undefined)}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(date, task.id);
      }}
      className={chipClassName}
    >
      {content}
    </button>
  );
}

/**
 * 月网格日格（Things 式纸面克制风格）：日期 + 按优先级排列的色块，超长截断。
 * 外层使用语义化 div[role="button"] 以避免与内部可点击色块嵌套 button；
 * 点具体任务色块直开当天面板并展开该任务，点空白 / 日期 / +N 打开当天列表。
 * See ADR 2026-12-28-calendar-month-enhancements.
 */
export function CalendarDayCell({
  date,
  tasks,
  projects = [],
  deadlineProjects = [],
  deadlineTasks = [],
  previews = [],
  events = [],
  depsEnabled = false,
  draggableTasks = false,
  draggingTaskId = null,
  dropTargetActive = false,
  capacity,
  outOfMonth = false,
  selectedDay = false,
  demoteTodayFill = false,
  interactiveChips = true,
  hideChips = false,
  borderless = false,
  selectedIds = [],
  onOpen,
}: CalendarDayCellProps) {
  const { t } = useTranslation();
  const dateKey = toInputDateValue(date);
  const todayCell = isToday(date);
  const { setNodeRef } = useDroppable({
    id: calendarDayDndId(dateKey),
    disabled: !draggableTasks,
  });

  const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
  const settledProjects = projects.filter((p) => p.status !== 'ACTIVE');
  const activeTasks = tasks.filter((task) => task.status === 'ACTIVE');
  const settledTasks = tasks.filter((task) => task.status !== 'ACTIVE');

  // Strict priority order: events → active projects → active tasks → deadline anchors → settled → previews.
  // See ADR 2026-12-28-calendar-month-enhancements.
  const entries = [
    ...events.map((entry) => ({ kind: 'event' as const, entry })),
    ...activeProjects.map((project) => ({ kind: 'project' as const, project })),
    ...activeTasks.map((task) => ({ kind: 'task' as const, task })),
    ...deadlineProjects.map((project) => ({ kind: 'deadline-project' as const, project })),
    ...deadlineTasks.map((task) => ({ kind: 'deadline-task' as const, task })),
    ...settledProjects.map((project) => ({ kind: 'project' as const, project })),
    ...settledTasks.map((task) => ({ kind: 'task' as const, task })),
    ...previews.map((preview) => ({ kind: 'preview' as const, preview })),
  ];
  const overflow = entries.length > capacity;
  const visible = overflow ? entries.slice(0, Math.max(0, capacity - 1)) : entries;
  const hiddenCount = entries.length - visible.length;

  const itemCount =
    tasks.length + projects.length + deadlineTasks.length + deadlineProjects.length;
  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(date);

  return (
    <div
      ref={setNodeRef}
      role="button"
      tabIndex={0}
      data-calendar-date={dateKey}
      data-selected={selectedDay ? 'true' : undefined}
      data-out-of-month={outOfMonth || undefined}
      data-drop-target={dropTargetActive ? 'true' : undefined}
      aria-label={t('calendar:dayCellLabel', { date: dateLabel, count: itemCount })}
      onClick={() => onOpen(date)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onOpen(date);
      }}
      className={cn(
        'flex min-h-0 min-w-0 cursor-pointer flex-col items-stretch overflow-hidden px-px pb-px pt-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 md:px-1 md:pb-1 md:pt-1',
        !borderless && 'border-t border-border/60',
        selectedDay && !dropTargetActive
          ? 'mx-[2px] my-1 rounded-lg bg-primary/[0.11] px-0.5 py-1 ring-1 ring-inset ring-primary/20 dark:bg-primary/[0.16]'
          : 'hover:bg-accent/30 active:bg-accent/60',
        dropTargetActive && 'bg-selection ring-1 ring-inset ring-primary/40 hover:bg-selection',
      )}
    >
      {/* 非本月只弱化内容，分隔线保持连续 */}
      <div className={cn('flex min-h-0 flex-col gap-px md:gap-0.5', outOfMonth && 'opacity-40')}>
        <div className="flex h-[18px] shrink-0 items-center justify-center md:h-6">
          <span
            className={cn(
              'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] tabular-nums text-muted-foreground md:h-6 md:min-w-6 md:text-xs',
              selectedDay
                ? 'bg-primary font-semibold text-primary-foreground'
                : todayCell && !demoteTodayFill
                  ? 'bg-primary font-semibold text-primary-foreground'
                  : todayCell && demoteTodayFill
                    ? 'font-semibold text-primary ring-1 ring-inset ring-primary/40'
                    : undefined,
            )}
          >
            {date.getDate()}
          </span>
        </div>

        {!hideChips &&
          visible.map((entry) => {
          if (entry.kind === 'event') {
            const { event } = entry.entry;
            return (
              <span
                key={`event:${event.id}`}
                data-calendar-event-chip
                className={cn(CALENDAR_CHIP_CLASS, 'bg-muted/60 text-foreground')}
              >
                {/* 内嵌圆角短色条对齐 CalendarEventRow，避免圆角元素单侧 border-left 彩条（DESIGN.md）。 */}
                <span
                  aria-hidden="true"
                  data-calendar-event-bar
                  className={cn(
                    'h-2 w-[2.5px] shrink-0 rounded-full md:h-2.5 md:w-[3px]',
                    CALENDAR_COLOR_CLASS[event.color].bar,
                  )}
                />
                <span className={CHIP_TEXT_CLASS}>{event.title || t('common:empty')}</span>
              </span>
            );
          }

          if (entry.kind === 'project') {
            const { project } = entry;
            const active = project.status === 'ACTIVE';
            const sameDayDue = isSameDayDeadline(project.dueDate, dateKey, active);
            const urgentDue = isDeadlineUrgent(project.dueDate, active);
            return (
              <span
                key={`project:${project.id}`}
                data-calendar-project-chip={project.id}
                className={cn(
                  CALENDAR_CHIP_CLASS,
                  active
                    ? urgentDue || sameDayDue
                      ? 'bg-deadline/15 text-foreground'
                      : 'bg-secondary text-foreground'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                <span className="flex shrink-0 items-center" aria-hidden="true">
                  <ProjectProgressPie
                    total={project.taskTotalCount}
                    completed={project.taskCompletedCount}
                    projectStatus={project.status}
                    start={project.start}
                    size={11}
                  />
                </span>
                {sameDayDue && (
                  <Flag
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 text-deadline max-md:h-2 max-md:w-2"
                  />
                )}
                <span className={CHIP_TEXT_CLASS}>{project.title || t('common:empty')}</span>
              </span>
            );
          }

          if (entry.kind === 'deadline-project') {
            const { project } = entry;
            return (
              <span
                key={`deadline-project:${project.id}`}
                data-calendar-deadline-chip={project.id}
                className={cn(CALENDAR_CHIP_CLASS, 'bg-deadline/15 text-foreground')}
              >
                <Flag
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 text-deadline max-md:h-2 max-md:w-2"
                />
                <span className={CHIP_TEXT_CLASS}>{project.title || t('common:empty')}</span>
              </span>
            );
          }

          if (entry.kind === 'deadline-task') {
            const { task } = entry;
            if (!interactiveChips) {
              return (
                <span
                  key={`deadline-task:${task.id}`}
                  data-calendar-deadline-chip={task.id}
                  className={cn(CALENDAR_CHIP_CLASS, 'bg-deadline/15 text-foreground')}
                >
                  <Flag
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 text-deadline max-md:h-2 max-md:w-2"
                  />
                  <span className={CHIP_TEXT_CLASS}>{task.title || t('common:empty')}</span>
                </span>
              );
            }
            return (
              <button
                key={`deadline-task:${task.id}`}
                type="button"
                data-calendar-deadline-chip={task.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(date, task.id);
                }}
                className={cn(
                  CALENDAR_CHIP_CLASS,
                  'cursor-pointer bg-deadline/15 text-foreground transition-colors hover:bg-deadline/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                )}
              >
                <Flag
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 text-deadline max-md:h-2 max-md:w-2"
                />
                <span className={CHIP_TEXT_CLASS}>{task.title || t('common:empty')}</span>
              </button>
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
                    CALENDAR_CHIP_CLASS,
                    'border border-dashed border-border text-muted-foreground',
                  )}
                >
                  <span className={CHIP_TEXT_CLASS}>
                    {entry.preview.title || t('common:empty')}
                  </span>
                </span>
              </Hint>
            );
          }

          return (
            <CalendarScheduledTaskChip
              key={entry.task.id}
              task={entry.task}
              date={date}
              dateKey={dateKey}
              depsEnabled={depsEnabled}
              draggable={draggableTasks}
              dragging={draggingTaskId === entry.task.id}
              selected={selectedIds.includes(entry.task.id)}
              interactive={interactiveChips}
              onOpen={onOpen}
            />
          );
        })}

        {!hideChips && hiddenCount > 0 && (
          <span className="block h-[14px] shrink-0 px-0.5 text-[10px] font-medium leading-[14px] text-muted-foreground md:h-5 md:px-1.5 md:text-xs md:leading-5">
            <span className="md:hidden">+{hiddenCount}</span>
            <span className="hidden md:inline">
              {t('calendar:overflowMore', { count: hiddenCount })}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
