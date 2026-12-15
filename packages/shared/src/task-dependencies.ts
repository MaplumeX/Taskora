import type { TaskDependencyRef, TaskGraphPosition } from './dtos/task.dto';
import { TaskStatus } from './enums/task.enum';

/**
 * Only active, non-trashed predecessors block downstream tasks; settled,
 * trashed, or archived-pruned predecessors satisfy the dependency.
 * See ADR 2026-12-14-task-dependencies.
 */
export function isDependencyActive(
  ref: Pick<TaskDependencyRef, 'status' | 'trashedAt'>,
): boolean {
  return ref.status === TaskStatus.ACTIVE && ref.trashedAt == null;
}

export function activeBlockedByOf(task: {
  blockedBy?: readonly TaskDependencyRef[];
}): TaskDependencyRef[] {
  return (task.blockedBy ?? []).filter(isDependencyActive);
}

export function isTaskBlocked(task: {
  status?: string;
  trashedAt?: string | null;
  blockedBy?: readonly TaskDependencyRef[];
}): boolean {
  if (task.status != null && task.status !== TaskStatus.ACTIVE) return false;
  if (task.trashedAt != null) return false;
  return activeBlockedByOf(task).length > 0;
}

/** Probe returning the current predecessor task IDs for a given task ID. */
export type TaskBlockedByProbe = (taskId: string) => readonly string[] | undefined;

/**
 * Returns true if `targetId` is reachable by walking predecessor edges starting from `startId`.
 * Guards with a visited set so un-repaired concurrent cycles never loop.
 * See ADR 2026-12-14-task-dependencies.
 */
export function canReachPredecessor(
  startId: string,
  targetId: string,
  blockedByOf: TaskBlockedByProbe,
): boolean {
  if (startId === targetId) return true;
  const visited = new Set<string>([startId]);
  const stack: string[] = [startId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const preds = blockedByOf(current);
    if (!preds) continue;
    for (const pred of preds) {
      if (pred === targetId) return true;
      if (!visited.has(pred)) {
        visited.add(pred);
        stack.push(pred);
      }
    }
  }
  return false;
}

/**
 * Returns true if setting `taskId`'s predecessors to `candidateBlockedByIds`
 * would introduce a self-dependency or cycle.
 */
export function blockedByCreatesCycle(
  taskId: string,
  candidateBlockedByIds: readonly string[],
  blockedByOf: TaskBlockedByProbe,
): boolean {
  for (const predId of candidateBlockedByIds) {
    if (predId === taskId) return true;
    if (canReachPredecessor(predId, taskId, blockedByOf)) return true;
  }
  return false;
}

/** Deduplicate, drop self-references and invalid entries, and sort stably for LWW convergence. */
export function normalizeBlockedByIds(
  ids: readonly string[] | null | undefined,
  selfId?: string,
): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const unique = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0) continue;
    if (selfId !== undefined && id === selfId) continue;
    unique.add(id);
  }
  return [...unique].sort();
}

/**
 * Normalize synced graph canvas coordinates into finite rounded integers (avoiding -0)
 * so field-level LWW digests converge stably across devices.
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function normalizeTaskGraphPosition(raw: unknown): TaskGraphPosition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as { x?: unknown; y?: unknown };
  if (typeof candidate.x !== 'number' || typeof candidate.y !== 'number') return null;
  if (!Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) return null;
  const x = Math.round(candidate.x) || 0;
  const y = Math.round(candidate.y) || 0;
  return { x, y };
}
