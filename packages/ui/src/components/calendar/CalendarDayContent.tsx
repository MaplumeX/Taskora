import { useMemo } from 'react';
import { Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import type { DayCalendarEvent, RepeatPreview } from '@taskora/api';
import type {
  ProjectFeedItem,
  ProjectResponseDto,
  TaskFeedItem,
  TaskResponseDto,
} from '@taskora/shared';

import { ProjectFeedRow } from '@/components/feed/ProjectFeedRow';
import { MultiSelectEnabledContext } from '@/components/task/multiSelectContext';
import { RepeatPreviewRow } from '@/components/task/RepeatPreviewRow';
import { TaskListView } from '@/components/task/TaskListView';
import { CalendarEventList } from './CalendarEventRow';

export interface CalendarDayContentProps {
  /** 当天按 Scheduled Date 归格的任务（活跃在前、已了结在后）。 */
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
  /** 是否允许左滑进入 Multi-Select Mode（桌面弹窗关闭，移动端分屏开启）。 */
  allowMultiSelect?: boolean;
  /** 点击项目跳转前回调（桌面弹窗用于顺手关闭弹层）。 */
  onNavigateProject?: () => void;
}

/** 延迟挂载 useNavigate，仅在当天确实包含项目行时才依赖 Router 上下文。 */
function CalendarDayProjectRow({
  item,
  showScheduledBadge,
  onNavigate,
}: {
  item: ProjectFeedItem | ProjectResponseDto;
  showScheduledBadge: boolean;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  return (
    <ProjectFeedRow
      item={item}
      showScheduledBadge={showScheduledBadge}
      onOpen={() => {
        onNavigate?.();
        navigate(`/projects/${item.id}`);
      }}
    />
  );
}

/**
 * 单日详情主体内容（日程 → 计划项目 → 计划任务 → 截止日期小节 → 下次预告），
 * 供桌面端居中 `CalendarDaySheet` 与移动端 `MobileCalendarSplitView` 共用。
 */
export function CalendarDayContent({
  tasks,
  projects = [],
  deadlineProjects = [],
  deadlineTasks = [],
  previews = [],
  events = [],
  allowMultiSelect = true,
  onNavigateProject,
}: CalendarDayContentProps) {
  const { t } = useTranslation();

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

  const taskSections = (
    <>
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
            <CalendarDayProjectRow
              key={project.id}
              item={project}
              showScheduledBadge
              onNavigate={onNavigateProject}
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
    </>
  );

  return (
    <>
      <CalendarEventList entries={events} />
      {projects.length > 0 && (
        <div className="flex flex-col pt-1">
          {projects.map((project) => (
            <CalendarDayProjectRow
              key={project.id}
              item={project}
              showScheduledBadge={false}
              onNavigate={onNavigateProject}
            />
          ))}
        </div>
      )}
      {allowMultiSelect ? (
        taskSections
      ) : (
        <MultiSelectEnabledContext.Provider value={false}>
          {taskSections}
        </MultiSelectEnabledContext.Provider>
      )}
      {previews.map((preview) => (
        <RepeatPreviewRow key={preview.sourceTaskId} preview={preview} />
      ))}
    </>
  );
}
