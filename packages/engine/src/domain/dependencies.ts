import {
  blockedByCreatesCycle,
  canReachPredecessor,
  normalizeBlockedByIds,
  type TaskBlockedByProbe,
} from '@taskora/shared';

export { blockedByCreatesCycle, type TaskBlockedByProbe };

/**
 * Filters out self-references and any predecessor edge that creates a cycle back to `taskId`.
 * Returns a deduplicated, sorted array for deterministic LWW convergence.
 */
export function stripCycleDependencies(
  taskId: string,
  blockedByIds: readonly string[],
  blockedByOf: TaskBlockedByProbe,
): string[] {
  const normalized = normalizeBlockedByIds(blockedByIds, taskId);
  const safe: string[] = [];
  for (const predId of normalized) {
    if (!canReachPredecessor(predId, taskId, blockedByOf)) {
      safe.push(predId);
    }
  }
  return safe;
}

/**
 * Remaps intra-project dependencies to newly generated task IDs on Project Duplicate
 * and Repeat Project Instance, dropping external-project references and self-links.
 */
export function remapProjectBlockedByIds(
  blockedByIds: readonly string[] | null | undefined,
  taskIdMap: ReadonlyMap<string, string>,
  selfNewId: string,
): string[] {
  if (!Array.isArray(blockedByIds) || blockedByIds.length === 0) return [];
  const mapped: string[] = [];
  for (const oldId of blockedByIds) {
    const nextId = taskIdMap.get(oldId);
    if (nextId && nextId !== selfNewId) mapped.push(nextId);
  }
  return normalizeBlockedByIds(mapped, selfNewId);
}

/**
 * Orders tasks so predecessors appear before successors (needed when inserting
 * self-referencing TaskDependency rows in a single Postgres transaction).
 * Tolerates malformed cycles deterministically by breaking ties in input order.
 */
export function topologicalTaskOrder<T extends { id: string; blockedByIds?: readonly string[] }>(
  tasks: readonly T[],
): T[] {
  if (tasks.length <= 1) return [...tasks];
  const byId = new Map<string, T>();
  for (const task of tasks) byId.set(task.id, task);

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];

  const visit = (task: T) => {
    if (visited.has(task.id) || visiting.has(task.id)) return;
    visiting.add(task.id);
    for (const predId of task.blockedByIds ?? []) {
      const pred = byId.get(predId);
      if (pred) visit(pred);
    }
    visiting.delete(task.id);
    visited.add(task.id);
    ordered.push(task);
  };

  for (const task of tasks) visit(task);
  return ordered;
}

/**
 * Computes minimal `blockedByIds` patches to chain `orderedTasks[0] → [1] → ... → [n-1]`.
 * Throws if adding any link would create a cycle with existing dependencies.
 */
export function planSequentialChain(
  orderedTasks: ReadonlyArray<{ id: string; blockedByIds?: readonly string[] }>,
  blockedByOf: TaskBlockedByProbe,
): Array<{ id: string; blockedByIds: string[] }> {
  if (orderedTasks.length < 2) return [];
  const overrides = new Map<string, string[]>();
  const effectiveBlockedBy: TaskBlockedByProbe = (id) => overrides.get(id) ?? blockedByOf(id);

  const patches: Array<{ id: string; blockedByIds: string[] }> = [];
  for (let i = 1; i < orderedTasks.length; i += 1) {
    const prev = orderedTasks[i - 1];
    const curr = orderedTasks[i];
    const currentList = normalizeBlockedByIds(
      effectiveBlockedBy(curr.id) ?? curr.blockedByIds ?? [],
      curr.id,
    );
    if (currentList.includes(prev.id)) continue;
    const nextList = normalizeBlockedByIds([...currentList, prev.id], curr.id);
    if (blockedByCreatesCycle(curr.id, nextList, effectiveBlockedBy)) {
      throw new Error(`Dependency cycle detected when chaining ${prev.id} -> ${curr.id}`);
    }
    overrides.set(curr.id, nextList);
    patches.push({ id: curr.id, blockedByIds: nextList });
  }
  return patches;
}
