import { useMemo } from 'react';
import { buildRepeatPreviews, type RepeatPreview } from '@taskora/engine';

import { currentLegacyDateTimeZone, currentTimeZone } from '@/utils/date';
import { useCalendarDay } from './useCalendarDay';
import { useScheduledTasksQuery } from './useScheduledTasksQuery';
import { useTasksQuery } from './useTasks';

/**
 * 下次预告（Repeat Preview，recurring-tasks-v2）：每条重复链的下一次，
 * 供 Upcoming / Calendar 渲染只读行。数据来自全部带计划日期的任务（含
 * 已了结），并合并所有带 repeatSourceId 的未进 Trash 派生实例（即使清除
 * 了计划日期也算已派生，避免出现幽灵预告），跨午夜 / 切换时区时重算。
 */
export function useRepeatPreviews(): RepeatPreview[] {
  const calendarDay = useCalendarDay();
  const { data: scheduledTasks } = useScheduledTasksQuery();
  const { data: linkedTasks } = useTasksQuery({ completed: true, hasRepeatSource: true });
  return useMemo(() => {
    if (!scheduledTasks) return [];
    const merged = linkedTasks?.length
      ? Array.from(new Map([...scheduledTasks, ...linkedTasks].map((t) => [t.id, t])).values())
      : scheduledTasks;
    return buildRepeatPreviews(merged, {
      timeZone: currentTimeZone(),
      legacyDateTimeZone: currentLegacyDateTimeZone(),
      now: new Date(),
    });
    // calendarDay 编码了时区与「今天」：变化即重算
  }, [scheduledTasks, linkedTasks, calendarDay]);
}
