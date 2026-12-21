/**
 * Replica 行 → DTO 映射（单一事实来源，各域 Engine backend 共用）。
 *
 * 字段口径与 hub 侧 REST 序列化一致（settledAt → completedAt 承载
 * Settled At 语义，ADR 2026-09-19-task-terminal-state-settled-at）；tagIds 数组经 tag index 解析为 Tag DTO
 * （已删除 Tag 的悬挂 id 被过滤）。
 */

import {
  resolveProjectViewMode,
  type ListOptions,
  type Positioned,
  type ReplicaRow,
} from '@taskora/engine';
import {
  DEFAULT_SMART_LIST_COLOR,
  DEFAULT_SMART_LIST_ICON,
  defaultSmartListRules,
  HeadingStatus,
  isSmartListColor,
  isSmartListIcon,
  normalizeReviewInterval,
  normalizeSmartListRules,
  normalizeTaskGraphPosition,
  ProjectStatus,
  Start,
  TaskStatus,
} from '@taskora/shared';
import type {
  AreaResponseDto,
  AttachmentResponseDto,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  RepeatRule,
  ReviewInterval,
  SmartListColor,
  SmartListIcon,
  SmartListResponseDto,
  SubtaskResponseDto,
  TagResponseDto,
  TaskDependencyRef,
  TaskResponseDto,
} from '@taskora/shared';

/** 副本行的排序视图（domain 的 planReorder / positionAtEnd 等的输入）。 */
export function positionedRows(rows: readonly ReplicaRow[]): Array<Positioned & { id: string }> {
  return rows.map((row) => ({
    id: row.id,
    position: typeof row.fields.position === 'string' ? row.fields.position : null,
  }));
}

export const SETTLED_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.COMPLETED,
  TaskStatus.CANCELLED,
]);

/**
 * Tag index：engine.list('tag') → id → TagResponseDto（各域 Engine
 * backend 共用；悬挂 id 的解析过滤由各 rowToDto 完成）。
 */
export async function tagIndexFor(engine: {
  list(entity: 'tag'): Promise<ReplicaRow[]>;
}): Promise<Map<string, TagResponseDto>> {
  const tags = await engine.list('tag');
  const index = new Map<string, TagResponseDto>();
  for (const row of tags) {
    index.set(row.id, tagRowToDto(row));
  }
  return index;
}

export function tagRowToDto(row: ReplicaRow): TagResponseDto {
  const f = row.fields;
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    color: (f.color as string) ?? '#3B82F6',
    position: typeof f.position === 'string' ? f.position : null,
    parentId: typeof f.parentId === 'string' ? f.parentId : null,
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

export function smartListRowToDto(row: ReplicaRow): SmartListResponseDto {
  const f = row.fields;
  const rules = normalizeSmartListRules(f.rules) ?? defaultSmartListRules();
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    icon: (isSmartListIcon(f.icon) ? f.icon : DEFAULT_SMART_LIST_ICON) as SmartListIcon,
    color: (isSmartListColor(f.color) ? f.color : DEFAULT_SMART_LIST_COLOR) as SmartListColor,
    rules,
    showCount: f.showCount === undefined || f.showCount === null ? true : Boolean(f.showCount),
    position: typeof f.position === 'string' ? f.position : null,
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

export function blockedByIdsOf(row: ReplicaRow): string[] {
  return Array.isArray(row.fields.blockedByIds)
    ? (row.fields.blockedByIds as string[]).filter((id): id is string => typeof id === 'string')
    : [];
}

export function taskRowToDependencyRef(row: ReplicaRow): TaskDependencyRef {
  const f = row.fields;
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    status: (f.status as TaskStatus) ?? TaskStatus.ACTIVE,
    trashedAt: (f.trashedAt as string | null) ?? null,
    projectId: (f.projectId as string | null) ?? null,
    areaId: (f.areaId as string | null) ?? null,
  };
}

export interface DependencyIndex {
  byId: Map<string, TaskDependencyRef>;
  blocks: Map<string, TaskDependencyRef[]>;
}

/**
 * Batch builds forward and reverse dependency lookups from Local Replica in one scan
 * so cross-project dependency status hydrates in O(N + E) without per-task queries.
 * See ADR 2026-12-14-task-dependencies.
 */
export function buildDependencyIndex(rows: readonly ReplicaRow[]): DependencyIndex {
  const byId = new Map<string, TaskDependencyRef>();
  const blocks = new Map<string, TaskDependencyRef[]>();
  for (const row of rows) {
    byId.set(row.id, taskRowToDependencyRef(row));
  }
  for (const row of rows) {
    const depIds = blockedByIdsOf(row);
    if (depIds.length === 0) continue;
    const ref = byId.get(row.id)!;
    for (const predId of depIds) {
      const list = blocks.get(predId) ?? [];
      list.push(ref);
      blocks.set(predId, list);
    }
  }
  return { byId, blocks };
}

// Sparse dependency hydration scans only tasks with non-empty blockedByIds and their
// referenced predecessors instead of full-scanning the entire task table.
// See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
export async function dependencyIndexFor(engine: {
  list(entity: 'task', options?: ListOptions): Promise<ReplicaRow[]>;
}): Promise<DependencyIndex> {
  const dependents = await engine.list('task', {
    where: { blockedByIds: { nonEmptyJsonArray: true } },
  });
  if (dependents.length === 0) {
    return { byId: new Map(), blocks: new Map() };
  }
  const dependentIds = new Set(dependents.map((row) => row.id));
  const missingPredIds: string[] = [];
  for (const row of dependents) {
    for (const predId of blockedByIdsOf(row)) {
      if (!dependentIds.has(predId)) missingPredIds.push(predId);
    }
  }
  const predecessors =
    missingPredIds.length > 0
      ? await engine.list('task', { where: { id: { in: [...new Set(missingPredIds)] } } })
      : [];
  return buildDependencyIndex([...dependents, ...predecessors]);
}

export function taskRowToDto(
  row: ReplicaRow,
  tags: Map<string, TagResponseDto>,
  deps?: DependencyIndex,
  counts?: { subtaskCount?: number; attachmentCount?: number },
): TaskResponseDto {
  const f = row.fields;
  const tagIds = Array.isArray(f.tagIds) ? (f.tagIds as string[]) : [];
  const blockedByIds = [...new Set(blockedByIdsOf(row))].sort();
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    notes: (f.notes as string | null) ?? null,
    scheduledDate: (f.scheduledDate as string | null) ?? null,
    start: (f.start as Start) ?? Start.INBOX,
    reminderTime: (f.reminderTime as string | null) ?? null,
    repeatRule: (f.repeatRule as RepeatRule | null) ?? null,
    repeatSourceId: (f.repeatSourceId as string | null) ?? null,
    occurrenceDate: (f.occurrenceDate as string | null) ?? null,
    dueDate: (f.dueDate as string | null) ?? null,
    status: (f.status as TaskStatus) ?? TaskStatus.ACTIVE,
    // DTO 字段名保留 completedAt，承载 Settled At 语义（ADR 2026-09-19-task-terminal-state-settled-at）。
    completedAt: (f.settledAt as string | null) ?? null,
    trashedAt: (f.trashedAt as string | null) ?? null,
    position: typeof f.position === 'string' ? f.position : null,
    projectId: (f.projectId as string | null) ?? null,
    headingId: (f.headingId as string | null) ?? null,
    areaId: (f.areaId as string | null) ?? null,
    tags: tagIds.map((id) => tags.get(id)).filter((t): t is TagResponseDto => t !== undefined),
    ...(counts?.subtaskCount !== undefined ? { subtaskCount: counts.subtaskCount } : {}),
    ...(counts?.attachmentCount !== undefined ? { attachmentCount: counts.attachmentCount } : {}),
    blockedByIds,
    blockedBy: deps
      ? blockedByIds
          .map((id) => deps.byId.get(id))
          .filter((ref): ref is TaskDependencyRef => ref !== undefined)
      : [],
    blocks: deps ? (deps.blocks.get(row.id) ?? []) : [],
    graphPosition: normalizeTaskGraphPosition(f.graphPosition),
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

export function subtaskRowToDto(row: ReplicaRow): SubtaskResponseDto {
  const f = row.fields;
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    status: (f.status as TaskStatus) ?? TaskStatus.ACTIVE,
    completedAt: (f.settledAt as string | null) ?? null,
    position: typeof f.position === 'string' ? f.position : null,
    taskId: (f.taskId as string) ?? '',
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

export function attachmentRowToDto(row: ReplicaRow): AttachmentResponseDto {
  const f = row.fields;
  return {
    id: row.id,
    taskId: (f.taskId as string) ?? '',
    name: (f.name as string) ?? '',
    mimeType: (f.mimeType as string | null) ?? 'application/octet-stream',
    size: typeof f.size === 'number' ? f.size : 0,
    blobHash: (f.blobHash as string) ?? '',
    position: typeof f.position === 'string' ? f.position : null,
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

/** 附件行 → 重复派生的复制来源（元数据原样，指向同一 Blob）。 */
export function attachmentSources(rows: readonly ReplicaRow[]) {
  return rows.map((row) => {
    const dto = attachmentRowToDto(row);
    return {
      id: dto.id,
      taskId: dto.taskId,
      name: dto.name,
      mimeType: dto.mimeType,
      size: dto.size,
      blobHash: dto.blobHash,
      position: dto.position ?? null,
    };
  });
}

export function projectRowToDto(
  row: ReplicaRow,
  tags: Map<string, TagResponseDto>,
  taskTotalCount: number,
  taskCompletedCount: number,
): ProjectResponseDto {
  const f = row.fields;
  const tagIds = Array.isArray(f.tagIds) ? (f.tagIds as string[]) : [];
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    notes: (f.notes as string | null) ?? null,
    areaId: (f.areaId as string | null) ?? null,
    headingId: (f.headingId as string | null) ?? null,
    position: typeof f.position === 'string' ? f.position : null,
    status: (f.status as ProjectStatus) ?? ProjectStatus.ACTIVE,
    start: (f.start as Start) ?? Start.ANYTIME,
    scheduledDate: (f.scheduledDate as string | null) ?? null,
    dueDate: (f.dueDate as string | null) ?? null,
    repeatRule: (f.repeatRule as RepeatRule | null) ?? null,
    repeatSourceId: (f.repeatSourceId as string | null) ?? null,
    occurrenceDate: (f.occurrenceDate as string | null) ?? null,
    ...reviewFieldsOf(f),
    viewMode: resolveProjectViewMode(f.viewMode),
    completedAt: (f.completedAt as string | null) ?? null,
    trashedAt: (f.trashedAt as string | null) ?? null,
    tags: tagIds.map((id) => tags.get(id)).filter((t): t is TagResponseDto => t !== undefined),
    taskTotalCount,
    taskCompletedCount,
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

export function areaRowToDto(row: ReplicaRow, tags: Map<string, TagResponseDto>): AreaResponseDto {
  const f = row.fields;
  const tagIds = Array.isArray(f.tagIds) ? (f.tagIds as string[]) : [];
  return {
    id: row.id,
    title: (f.title as string) ?? '',
    notes: (f.notes as string | null) ?? null,
    position: typeof f.position === 'string' ? f.position : null,
    ...reviewFieldsOf(f),
    tags: tagIds.map((id) => tags.get(id)).filter((t): t is TagResponseDto => t !== undefined),
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}

/**
 * Project / Area 的回顾字段（间隔 null 为跟随默认，上次回顾日 null 为从未回顾）
 * 与隐藏稍后项（空即显示）。
 */
function reviewFieldsOf(f: ReplicaRow['fields']): {
  reviewInterval: ReviewInterval | null;
  nextReviewDate: string | null;
  lastReviewedOn: string | null;
  hideLaterItems: boolean;
  hideBlockedItems: boolean;
} {
  return {
    reviewInterval: normalizeReviewInterval(f.reviewInterval),
    nextReviewDate: (f.nextReviewDate as string | null) ?? null,
    lastReviewedOn: (f.lastReviewedOn as string | null) ?? null,
    hideLaterItems: f.hideLaterItems === true,
    hideBlockedItems: f.hideBlockedItems === true,
  };
}

export function projectHeadingRowToDto(row: ReplicaRow): ProjectHeadingResponseDto {
  const f = row.fields;
  return {
    id: row.id,
    projectId: (f.projectId as string | null) ?? null,
    areaId: (f.areaId as string | null) ?? null,
    title: (f.title as string) ?? '',
    position: typeof f.position === 'string' ? f.position : null,
    status: (f.status as HeadingStatus) ?? HeadingStatus.ACTIVE,
    completedAt: (f.completedAt as string | null) ?? null,
    createdAt: (f.createdAt as string) ?? new Date().toISOString(),
    updatedAt: (f.updatedAt as string) ?? new Date().toISOString(),
  };
}
