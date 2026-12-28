import { useMemo } from 'react';
import { Flag, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import {
  Start,
  type ProjectFeedItem,
  type ProjectResponseDto,
  type TaskFeedItem,
  type TaskResponseDto,
} from '@taskora/shared';
import {
  i18n,
  toInputDateValue,
  useCreateTask,
  useUiInteractionStore,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';

import { ProjectFeedRow } from '@/components/feed/ProjectFeedRow';
import { MultiSelectEnabledContext } from '@/components/task/multiSelectContext';
import { RepeatPreviewRow } from '@/components/task/RepeatPreviewRow';
import { TaskListView } from '@/components/task/TaskListView';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import { CalendarEventList } from './CalendarEventRow';

interface Props {
  /** 打开的日期；null 为关闭。 */
  date: Date | null;
  tasks: TaskResponseDto[];
  /** 当天按 Scheduled Date 归格的项目。 */
  projects?: ProjectResponseDto[];
  /** 当天按 Deadline 落格的项目（跨日 / 无计划日）。 */
  deadlineProjects?: ProjectFeedItem[];
  /** 当天按 Deadline 落格的任务（跨日 / 无计划日）。 */
  deadlineTasks?: TaskFeedItem[];
  /** 当天的下次预告（只读，排在任务之后）。 */
  previews?: RepeatPreview[];
  /** 当天的日程（只读，排在任务之前）。 */
  events?: DayCalendarEvent[];
  /** 当前页面正按单个 Tag 过滤时附带的默认标签，避免新建任务瞬间被过滤隐藏。 */
  defaultTagIds?: string[];
  onClose: () => void;
}

/** 延迟挂载 useNavigate，仅在当天确实包含项目行时才依赖 Router 上下文。 */
function CalendarSheetProjectRow({
  item,
  showScheduledBadge,
  onNavigate,
}: {
  item: ProjectFeedItem | ProjectResponseDto;
  showScheduledBadge: boolean;
  onNavigate: () => void;
}) {
  const navigate = useNavigate();
  return (
    <ProjectFeedRow
      item={item}
      showScheduledBadge={showScheduledBadge}
      onOpen={() => {
        onNavigate();
        navigate(`/projects/${item.id}`);
      }}
    />
  );
}

/**
 * 日历「点格子看当天」的面板：窄屏为底部面板、宽屏为居中卡片；内容是
 * 标准项目行与任务行（完整标题、勾选、项目归属、原地展开编辑），顶栏支持
 * 为该天就地新建任务。基于 Radix Dialog，Escape / 系统返回手势可关。
 * See ADR 2026-12-28-calendar-month-enhancements.
 */
export function CalendarDaySheet({
  date,
  tasks,
  projects = [],
  deadlineProjects = [],
  deadlineTasks = [],
  previews = [],
  events = [],
  defaultTagIds,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const setExpandedId = useUiInteractionStore((s) => s.setExpandedId);
  const createTask = useCreateTask();

  const title = date
    ? new Intl.DateTimeFormat(i18n.language, {
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(date)
    : '';

  const deadlineTaskDtos = useMemo(
    () =>
      deadlineTasks.map(
        (item) =>
          ({
            ...item,
            subtasks: [],
          }) as TaskResponseDto,
      ),
    [deadlineTasks],
  );

  const hasDeadlines = deadlineProjects.length > 0 || deadlineTaskDtos.length > 0;
  const hasOtherItems =
    events.length > 0 || projects.length > 0 || hasDeadlines || previews.length > 0;

  const handleClose = () => {
    setExpandedId(null);
    onClose();
  };

  const handleAddTask = async () => {
    if (!date || createTask.isPending) return;
    const dateKey = toInputDateValue(date);
    try {
      const created = await createTask.mutateAsync({
        title: '',
        start: Start.ANYTIME,
        scheduledDate: dateKey,
        ...(defaultTagIds && defaultTagIds.length > 0 ? { tagIds: defaultTagIds } : {}),
      });
      setExpandedId(created.id);
    } catch {
      toast.error(t('common:operationFailed'));
    }
  };

  return (
    <Dialog
      open={date !== null}
      onOpenChange={(open) => {
        if (open) return;
        // 面板里展开的任务随面板一起收起，避免回到网格后残留展开态。
        handleClose();
      }}
    >
      <DialogContent
        hideClose
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className={cn(
          // 窄屏：底部面板（随键盘上移）
          'bottom-[var(--kb-inset,0px)] left-0 right-0 top-auto flex max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 p-0 pb-[var(--safe-area-bottom)] data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom sm:rounded-b-none sm:rounded-t-2xl max-md:max-w-none',
          // 宽屏：居中卡片
          'md:bottom-auto md:left-1/2 md:right-auto md:top-1/2 md:max-h-[70vh] md:w-[28rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border md:pb-0 md:data-[state=closed]:slide-out-to-bottom-2 md:data-[state=open]:slide-in-from-bottom-2',
        )}
      >
        <div className="flex shrink-0 items-center justify-between pl-4 pr-1 pt-2">
          <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
          <div className="flex items-center">
            <Hint label={t('calendar:addTask')}>
              <button
                type="button"
                aria-label={t('calendar:addTask')}
                disabled={createTask.isPending}
                onClick={() => void handleAddTask()}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-accent disabled:pointer-events-none disabled:opacity-40"
              >
                <Plus className="h-5 w-5" />
              </button>
            </Hint>
            <DialogClose
              aria-label={t('common:close')}
              className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-accent"
            >
              <X className="h-5 w-5" />
            </DialogClose>
          </div>
        </div>
        <div className="min-h-0 overflow-y-auto px-2 pb-4">
          <CalendarEventList entries={events} />
          {projects.length > 0 && (
            <div className="flex flex-col pt-1">
              {projects.map((project) => (
                <CalendarSheetProjectRow
                  key={project.id}
                  item={project}
                  showScheduledBadge={false}
                  onNavigate={handleClose}
                />
              ))}
            </div>
          )}
          {/* 多选工具栏在卡片之下，当天列表不支持左滑多选。 */}
          <MultiSelectEnabledContext.Provider value={false}>
            <TaskListView
              tasks={tasks}
              emptyHint={t('calendar:dayEmpty')}
              hideEmptyState={hasOtherItems}
              selectionRank={0}
            />
            {hasDeadlines && (
              <div className="mt-3 flex flex-col" data-calendar-deadlines-section>
                <div className="mb-1 flex items-center gap-1.5 border-b border-border/60 px-2 pb-1 text-meta font-semibold text-muted-foreground">
                  <Flag className="h-3.5 w-3.5 text-deadline" aria-hidden="true" />
                  <span>{t('calendar:deadlinesSection')}</span>
                </div>
                {deadlineProjects.map((project) => (
                  <CalendarSheetProjectRow
                    key={project.id}
                    item={project}
                    showScheduledBadge
                    onNavigate={handleClose}
                  />
                ))}
                {deadlineTaskDtos.length > 0 && (
                  <TaskListView
                    tasks={deadlineTaskDtos}
                    sortable={false}
                    hideEmptyState
                    selectionRank={1}
                  />
                )}
              </div>
            )}
          </MultiSelectEnabledContext.Provider>
          {previews.map((preview) => (
            <RepeatPreviewRow key={preview.sourceTaskId} preview={preview} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
