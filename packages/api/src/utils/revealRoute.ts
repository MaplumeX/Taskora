/**
 * Reveal Task 的目标路由（reminder-actions spec）：给定任务，选出最能
 * 容纳它的视图。顺序：Today 可见 → 所属 Project → 所属 Area → 按
 * start 与计划日期落到 Upcoming / Someday / Anytime / Inbox；已了结落 Logbook。
 * 已进 Trash 默认返回 null（通知场景：只打开 App，不导航）；allowTrash
 * （Quick Find 的继续搜索）时落 Trash。
 */

import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

import { toDateKey, todayDateKey } from './date';

export type RevealTarget = Pick<
  TaskResponseDto,
  'status' | 'trashedAt' | 'start' | 'scheduledDate' | 'projectId' | 'areaId'
>;

export interface RevealRouteOptions {
  now?: Date;
  allowTrash?: boolean;
  /** 已了结任务的所属项目是否已移入 Logbook（对齐 Things 3：任务不在 Logbook 主列表，应跳项目页）。 */
  projectLogged?: boolean;
}

export function revealRouteFor(
  task: RevealTarget,
  { now = new Date(), allowTrash = false, projectLogged = false }: RevealRouteOptions = {},
): string | null {
  if (task.trashedAt != null) return allowTrash ? '/trash' : null;
  if (task.status !== TaskStatus.ACTIVE) {
    return projectLogged && task.projectId ? `/projects/${task.projectId}` : '/logbook';
  }
  const dated = task.scheduledDate != null;
  if (dated && toDateKey(task.scheduledDate!) <= todayDateKey(now)) return '/today';
  if (task.projectId) return `/projects/${task.projectId}`;
  if (task.areaId) return `/areas/${task.areaId}`;
  if (dated) return '/upcoming';
  if (task.start === Start.SOMEDAY) return '/someday';
  if (task.start === Start.ANYTIME) return '/anytime';
  return '/inbox';
}
