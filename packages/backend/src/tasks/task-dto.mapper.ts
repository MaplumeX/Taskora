import { normalizeRepeatRule } from '@taskora/engine';
import {
  normalizeTaskGraphPosition,
  type RepeatRule,
  type TaskDependencyRef,
  type TaskGraphPosition,
  type TaskStatus,
} from '@taskora/shared';

export const TASK_DEPENDENCY_REF_SELECT = {
  id: true,
  title: true,
  status: true,
  trashedAt: true,
  projectId: true,
  areaId: true,
} as const;

export const TASK_DEPENDENCY_INCLUDE = {
  blockedBy: {
    select: {
      dependsOnTaskId: true,
      dependsOnTask: { select: TASK_DEPENDENCY_REF_SELECT },
    },
  },
  blocks: {
    select: {
      taskId: true,
      task: { select: TASK_DEPENDENCY_REF_SELECT },
    },
  },
} as const;

interface RawDependencyRefRow {
  id: string;
  title: string;
  status: string;
  trashedAt: Date | null;
  projectId: string | null;
  areaId: string | null;
}

export interface RawTaskDependencies {
  blockedBy?: Array<{ dependsOnTaskId: string; dependsOnTask?: RawDependencyRefRow | null }>;
  blocks?: Array<{ taskId: string; task?: RawDependencyRefRow | null }>;
}

function toDependencyRef(row: RawDependencyRefRow): TaskDependencyRef {
  return {
    id: row.id,
    title: row.title,
    status: row.status as TaskStatus,
    trashedAt: row.trashedAt ? row.trashedAt.toISOString() : null,
    projectId: row.projectId,
    areaId: row.areaId,
  };
}

export function mapTaskDependencies(row: RawTaskDependencies): {
  blockedByIds: string[];
  blockedBy: TaskDependencyRef[];
  blocks: TaskDependencyRef[];
} {
  const blockedByRows = row.blockedBy ?? [];
  const blocksRows = row.blocks ?? [];
  return {
    blockedByIds: blockedByRows.map((edge) => edge.dependsOnTaskId).sort(),
    blockedBy: blockedByRows
      .filter((edge): edge is { dependsOnTaskId: string; dependsOnTask: RawDependencyRefRow } =>
        Boolean(edge.dependsOnTask),
      )
      .map((edge) => toDependencyRef(edge.dependsOnTask)),
    blocks: blocksRows
      .filter((edge): edge is { taskId: string; task: RawDependencyRefRow } => Boolean(edge.task))
      .map((edge) => toDependencyRef(edge.task)),
  };
}

/**
 * Task / Subtask 行 → 响应 DTO 的字段映射。
 *
 * 物理列 `settledAt`（了结时间，ADR 2026-09-19-task-terminal-state-settled-at）在 API 形状上仍以既有字段名
 * `completedAt` 下发（前端兼容优先）——该字段承载 Settled At 语义：
 * status 表达"怎么了的结"（COMPLETED / CANCELLED），时间戳只记录"何时了结"。
 */

/**
 * 把行上的 `settledAt` 重命名为 DTO 字段 `completedAt`（丢弃原键）。
 * 适用于 Task 与 Subtask 行（含任意 include 形状）。
 */
export function settledToCompletedAt<T extends { settledAt: Date | null }>(
  row: T,
): Omit<T, 'settledAt'> & { completedAt: Date | null } {
  const { settledAt, ...rest } = row;
  return { ...rest, completedAt: settledAt };
}

/**
 * repeatRule 列（TEXT JSON）→ DTO 规则对象。坏 JSON 归 null（毒丸
 * 防御：不击穿读路径）；经 normalizeRepeatRule 收敛为规范形。
 */
export function parseRepeatRule(raw: string | null): RepeatRule | null {
  if (!raw) return null;
  try {
    return normalizeRepeatRule(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * graphPosition 列（TEXT JSON）→ DTO 坐标对象。坏 JSON 归 null。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function parseGraphPosition(raw: string | null | undefined): TaskGraphPosition | null {
  if (!raw) return null;
  try {
    return normalizeTaskGraphPosition(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Task / Project 行的 repeatRule（以及 Task 行的 graphPosition）替换为 DTO 对象。 */
export function withRepeatRuleDto<
  T extends { repeatRule: string | null; graphPosition?: string | null },
>(
  row: T,
): Omit<T, 'repeatRule' | 'graphPosition'> & {
  repeatRule: RepeatRule | null;
} & ('graphPosition' extends keyof T ? { graphPosition: TaskGraphPosition | null } : object) {
  const { repeatRule, ...rest } = row;
  if ('graphPosition' in row) {
    return {
      ...rest,
      repeatRule: parseRepeatRule(repeatRule),
      graphPosition: parseGraphPosition(row.graphPosition),
    } as never;
  }
  return { ...rest, repeatRule: parseRepeatRule(repeatRule) } as never;
}
