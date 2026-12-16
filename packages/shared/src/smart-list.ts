import { addCalendarDays, calendarDateKey } from './calendar-date';
import { isLaterProject, isLaterTask } from './later-project';
import { isDependencyActive } from './task-dependencies';
import type { TaskDependencyRef } from './dtos/task.dto';
import { Start, TaskStatus } from './enums/task.enum';

// Shared rule schema, normalizer, and evaluator are the single source of truth
// across Local Replica, REST, Assistant, MCP, and CLI so results never drift.
// See ADR 2026-12-16-smart-lists.

export const SMART_LIST_ICONS = [
  'sparkles',
  'filter',
  'flame',
  'clock',
  'flag',
  'bookmark',
  'compass',
  'layers',
  'tag',
  'target',
  'zap',
  'inbox',
  'calendar',
  'list',
] as const;

export type SmartListIcon = (typeof SMART_LIST_ICONS)[number];

export const DEFAULT_SMART_LIST_ICON: SmartListIcon = 'sparkles';

// Calibrated light/dark icon palette; intentionally omits Deadline red so red stays reserved.
// See ADR 2026-09-27-things3-visual-language and ADR 2026-12-16-smart-lists.
export const SMART_LIST_COLORS = [
  'blue',
  'indigo',
  'violet',
  'pink',
  'amber',
  'emerald',
  'teal',
  'slate',
] as const;

export type SmartListColor = (typeof SMART_LIST_COLORS)[number];

export const DEFAULT_SMART_LIST_COLOR: SmartListColor = 'blue';

export const SMART_LIST_COMBINATORS = ['AND', 'OR', 'NOT'] as const;

export type SmartListRuleCombinator = (typeof SMART_LIST_COMBINATORS)[number];

/** Maximum nesting depth (root group is depth 1) to prevent degenerate trees. */
export const SMART_LIST_MAX_DEPTH = 4;

/** Maximum total nodes (groups + conditions) inside a single Smart List rule tree. */
export const SMART_LIST_MAX_NODES = 50;

export type SmartListTagsCondition = {
  type: 'condition';
  field: 'tags';
  op: 'hasAny' | 'hasAll' | 'hasNone' | 'isEmpty';
  tagIds?: string[];
};

export type SmartListStartCondition = {
  type: 'condition';
  field: 'start';
  op: 'is' | 'isNot';
  values: Start[];
};

export type SmartListLaterCondition = {
  type: 'condition';
  field: 'later';
  op: 'isLaterItem' | 'isNotLaterItem' | 'inLaterProject' | 'notInLaterProject';
};

export type SmartListScheduledDateCondition = {
  type: 'condition';
  field: 'scheduledDate';
  op:
    | 'today'
    | 'tomorrow'
    | 'past'
    | 'nextDays'
    | 'pastDays'
    | 'before'
    | 'after'
    | 'on'
    | 'hasDate'
    | 'noDate';
  days?: number;
  date?: string;
};

export type SmartListDueDateCondition = {
  type: 'condition';
  field: 'dueDate';
  op: 'today' | 'overdue' | 'nextDays' | 'before' | 'after' | 'on' | 'hasDate' | 'noDate';
  days?: number;
  date?: string;
};

export type SmartListContainerCondition = {
  type: 'condition';
  field: 'container';
  op: 'inArea' | 'notInArea' | 'inProject' | 'notInProject' | 'unfiled' | 'filed';
  areaIds?: string[];
  projectIds?: string[];
};

export type SmartListAttributeCondition = {
  type: 'condition';
  field: 'attribute';
  op:
    | 'hasReminder'
    | 'noReminder'
    | 'hasRepeatRule'
    | 'noRepeatRule'
    | 'hasIncompleteSubtasks'
    | 'noIncompleteSubtasks'
    | 'hasAttachments'
    | 'noAttachments'
    | 'hasNotes'
    | 'noNotes';
};

export type SmartListTextCondition = {
  type: 'condition';
  field: 'text';
  op: 'contains' | 'notContains';
  query: string;
};

export type SmartListDependencyCondition = {
  type: 'condition';
  field: 'dependency';
  op: 'blocked' | 'unblocked' | 'blocking';
};

export type SmartListCondition =
  | SmartListTagsCondition
  | SmartListStartCondition
  | SmartListLaterCondition
  | SmartListScheduledDateCondition
  | SmartListDueDateCondition
  | SmartListContainerCondition
  | SmartListAttributeCondition
  | SmartListTextCondition
  | SmartListDependencyCondition;

export interface SmartListRuleGroup {
  type: 'group';
  combinator: SmartListRuleCombinator;
  children: SmartListRuleNode[];
}

export type SmartListRuleNode = SmartListRuleGroup | SmartListCondition;

export function defaultSmartListRules(): SmartListRuleGroup {
  return { type: 'group', combinator: 'AND', children: [] };
}

export function isSmartListIcon(value: unknown): value is SmartListIcon {
  return typeof value === 'string' && (SMART_LIST_ICONS as readonly string[]).includes(value);
}

export function isSmartListColor(value: unknown): value is SmartListColor {
  return typeof value === 'string' && (SMART_LIST_COLORS as readonly string[]).includes(value);
}

const VALID_STARTS = new Set<string>(Object.values(Start));
const VALID_COMBINATORS = new Set<string>(SMART_LIST_COMBINATORS);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeStringIdArray(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') return null;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeDays(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const n = Math.trunc(raw);
  if (n < 0 || n > 3650) return null;
  return n;
}

function normalizeCalendarDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !ISO_DATE_RE.test(raw)) return null;
  try {
    return calendarDateKey(raw);
  } catch {
    return null;
  }
}

function normalizeCondition(raw: Record<string, unknown>): SmartListCondition | null {
  const field = raw.field;
  const op = raw.op;
  if (typeof field !== 'string' || typeof op !== 'string') return null;

  switch (field) {
    case 'tags': {
      if (op === 'isEmpty') {
        return { type: 'condition', field: 'tags', op: 'isEmpty' };
      }
      if (op === 'hasAny' || op === 'hasAll' || op === 'hasNone') {
        const tagIds = raw.tagIds === undefined ? [] : normalizeStringIdArray(raw.tagIds);
        if (!tagIds) return null;
        return { type: 'condition', field: 'tags', op, tagIds };
      }
      return null;
    }

    case 'start': {
      if (op !== 'is' && op !== 'isNot') return null;
      if (!Array.isArray(raw.values)) return null;
      const seen = new Set<Start>();
      const values: Start[] = [];
      for (const v of raw.values) {
        if (typeof v !== 'string' || !VALID_STARTS.has(v)) return null;
        const start = v as Start;
        if (!seen.has(start)) {
          seen.add(start);
          values.push(start);
        }
      }
      return { type: 'condition', field: 'start', op, values };
    }

    case 'later': {
      if (
        op === 'isLaterItem' ||
        op === 'isNotLaterItem' ||
        op === 'inLaterProject' ||
        op === 'notInLaterProject'
      ) {
        return { type: 'condition', field: 'later', op };
      }
      return null;
    }

    case 'scheduledDate': {
      if (
        op === 'today' ||
        op === 'tomorrow' ||
        op === 'past' ||
        op === 'hasDate' ||
        op === 'noDate'
      ) {
        return { type: 'condition', field: 'scheduledDate', op };
      }
      if (op === 'nextDays' || op === 'pastDays') {
        const days = normalizeDays(raw.days);
        if (days === null) return null;
        return { type: 'condition', field: 'scheduledDate', op, days };
      }
      if (op === 'before' || op === 'after' || op === 'on') {
        const date = normalizeCalendarDate(raw.date);
        if (!date) return null;
        return { type: 'condition', field: 'scheduledDate', op, date };
      }
      return null;
    }

    case 'dueDate': {
      if (op === 'today' || op === 'overdue' || op === 'hasDate' || op === 'noDate') {
        return { type: 'condition', field: 'dueDate', op };
      }
      if (op === 'nextDays') {
        const days = normalizeDays(raw.days);
        if (days === null) return null;
        return { type: 'condition', field: 'dueDate', op, days };
      }
      if (op === 'before' || op === 'after' || op === 'on') {
        const date = normalizeCalendarDate(raw.date);
        if (!date) return null;
        return { type: 'condition', field: 'dueDate', op, date };
      }
      return null;
    }

    case 'container': {
      if (op === 'unfiled' || op === 'filed') {
        return { type: 'condition', field: 'container', op };
      }
      if (op === 'inArea' || op === 'notInArea') {
        const areaIds = raw.areaIds === undefined ? [] : normalizeStringIdArray(raw.areaIds);
        if (!areaIds) return null;
        return { type: 'condition', field: 'container', op, areaIds };
      }
      if (op === 'inProject' || op === 'notInProject') {
        const projectIds =
          raw.projectIds === undefined ? [] : normalizeStringIdArray(raw.projectIds);
        if (!projectIds) return null;
        return { type: 'condition', field: 'container', op, projectIds };
      }
      return null;
    }

    case 'attribute': {
      if (
        op === 'hasReminder' ||
        op === 'noReminder' ||
        op === 'hasRepeatRule' ||
        op === 'noRepeatRule' ||
        op === 'hasIncompleteSubtasks' ||
        op === 'noIncompleteSubtasks' ||
        op === 'hasAttachments' ||
        op === 'noAttachments' ||
        op === 'hasNotes' ||
        op === 'noNotes'
      ) {
        return { type: 'condition', field: 'attribute', op };
      }
      return null;
    }

    case 'text': {
      if (op !== 'contains' && op !== 'notContains') return null;
      if (typeof raw.query !== 'string') return null;
      return { type: 'condition', field: 'text', op, query: raw.query.slice(0, 200) };
    }

    case 'dependency': {
      if (op === 'blocked' || op === 'unblocked' || op === 'blocking') {
        return { type: 'condition', field: 'dependency', op };
      }
      return null;
    }

    default:
      return null;
  }
}

/**
 * Validates and normalizes a raw rule tree payload.
 * Returns null if malformed or exceeding depth (4) / node count (50) limits.
 */
export function normalizeSmartListRules(raw: unknown): SmartListRuleGroup | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let totalNodes = 0;

  const visitGroup = (node: unknown, depth: number): SmartListRuleGroup | null => {
    if (depth > SMART_LIST_MAX_DEPTH) return null;
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    const obj = node as Record<string, unknown>;
    if (obj.type !== 'group') return null;
    if (typeof obj.combinator !== 'string' || !VALID_COMBINATORS.has(obj.combinator)) return null;
    if (!Array.isArray(obj.children)) return null;

    totalNodes += 1;
    if (totalNodes > SMART_LIST_MAX_NODES) return null;

    const children: SmartListRuleNode[] = [];
    for (const child of obj.children) {
      if (!child || typeof child !== 'object' || Array.isArray(child)) return null;
      const childObj = child as Record<string, unknown>;
      if (childObj.type === 'group') {
        const normalizedGroup = visitGroup(childObj, depth + 1);
        if (!normalizedGroup) return null;
        children.push(normalizedGroup);
      } else if (childObj.type === 'condition') {
        totalNodes += 1;
        if (totalNodes > SMART_LIST_MAX_NODES) return null;
        const normalizedCondition = normalizeCondition(childObj);
        if (!normalizedCondition) return null;
        children.push(normalizedCondition);
      } else {
        return null;
      }
    }

    return {
      type: 'group',
      combinator: obj.combinator as SmartListRuleCombinator,
      children,
    };
  };

  return visitGroup(raw, 1);
}

/** Counts total nodes (groups + conditions) in a normalized rule tree. */
export function countSmartListRuleNodes(group: SmartListRuleGroup): number {
  let count = 1;
  for (const child of group.children) {
    count += child.type === 'group' ? countSmartListRuleNodes(child) : 1;
  }
  return count;
}

/** Collects all referenced Tag / Project / Area IDs across a rule tree. */
export function collectSmartListRefIds(rules: SmartListRuleGroup): {
  tagIds: string[];
  projectIds: string[];
  areaIds: string[];
} {
  const tagIds = new Set<string>();
  const projectIds = new Set<string>();
  const areaIds = new Set<string>();

  const walk = (group: SmartListRuleGroup) => {
    for (const child of group.children) {
      if (child.type === 'group') {
        walk(child);
      } else if (child.field === 'tags' && child.tagIds) {
        for (const id of child.tagIds) tagIds.add(id);
      } else if (child.field === 'container') {
        if (child.areaIds) for (const id of child.areaIds) areaIds.add(id);
        if (child.projectIds) for (const id of child.projectIds) projectIds.add(id);
      }
    }
  };
  walk(rules);

  return {
    tagIds: [...tagIds],
    projectIds: [...projectIds],
    areaIds: [...areaIds],
  };
}

/**
 * Remaps referenced Tag / Project / Area IDs inside a rule tree (for Data Package Import as Copy).
 * Unmapped IDs are preserved untouched so AND / NOT semantics are never silently inverted.
 */
export function remapSmartListRuleIds(
  rules: SmartListRuleGroup,
  maps: {
    tags?: ReadonlyMap<string, string>;
    projects?: ReadonlyMap<string, string>;
    areas?: ReadonlyMap<string, string>;
  },
): SmartListRuleGroup {
  const remapIds = (
    ids: readonly string[] | undefined,
    map: ReadonlyMap<string, string> | undefined,
  ): string[] | undefined => {
    if (!ids) return undefined;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      const next = map?.get(id) ?? id;
      if (!seen.has(next)) {
        seen.add(next);
        out.push(next);
      }
    }
    return out;
  };

  const walk = (group: SmartListRuleGroup): SmartListRuleGroup => ({
    type: 'group',
    combinator: group.combinator,
    children: group.children.map((child): SmartListRuleNode => {
      if (child.type === 'group') return walk(child);
      if (child.field === 'tags' && child.tagIds) {
        return { ...child, tagIds: remapIds(child.tagIds, maps.tags) ?? [] };
      }
      if (child.field === 'container') {
        if (child.areaIds) {
          return { ...child, areaIds: remapIds(child.areaIds, maps.areas) ?? [] };
        }
        if (child.projectIds) {
          return { ...child, projectIds: remapIds(child.projectIds, maps.projects) ?? [] };
        }
      }
      return child;
    }),
  });

  return walk(rules);
}

// --- Evaluation Engine ---

export interface SmartListTaskInput {
  id: string;
  title: string;
  notes?: string | null;
  start: Start | string;
  status: TaskStatus | string;
  trashedAt?: string | Date | null;
  scheduledDate?: string | Date | null;
  dueDate?: string | Date | null;
  reminderTime?: string | null;
  repeatRule?: unknown;
  projectId?: string | null;
  areaId?: string | null;
  position?: string | null;
  createdAt?: string | Date | null;
  tagIds?: readonly string[];
  tags?: ReadonlyArray<{ id: string }>;
  blockedByIds?: readonly string[];
  blockedBy?: readonly TaskDependencyRef[];
  hasIncompleteSubtasks?: boolean;
  subtasks?: ReadonlyArray<{ status: string }>;
  subtaskIncompleteCount?: number;
  hasAttachments?: boolean;
  attachmentCount?: number;
  attachments?: readonly unknown[];
}

export interface SmartListProjectInput {
  id: string;
  title?: string;
  areaId?: string | null;
  status: string;
  trashedAt?: string | Date | null;
  start: Start | string;
  scheduledDate?: string | Date | null;
  position?: string | null;
  tagIds?: readonly string[];
  tags?: ReadonlyArray<{ id: string }>;
}

export interface SmartListAreaInput {
  id: string;
  title?: string;
  position?: string | null;
  tagIds?: readonly string[];
  tags?: ReadonlyArray<{ id: string }>;
}

export interface SmartListTagInput {
  id: string;
  parentId?: string | null;
}

export interface SmartListEvalContext<T extends SmartListTaskInput = SmartListTaskInput> {
  todayKey: string;
  legacyTimeZone?: string;
  taskDependenciesEnabled?: boolean;
  tasks: readonly T[];
  projects: readonly SmartListProjectInput[];
  areas: readonly SmartListAreaInput[];
  tags: readonly SmartListTagInput[];
  incompleteSubtaskTaskIds?: ReadonlySet<string>;
  attachmentTaskIds?: ReadonlySet<string>;
}

export interface SmartListEvalIndex<T extends SmartListTaskInput = SmartListTaskInput> {
  todayKey: string;
  tomorrowKey: string;
  legacyTimeZone: string;
  taskDependenciesEnabled: boolean;
  activeTasks: readonly T[];
  projectById: ReadonlyMap<string, SmartListProjectInput>;
  areaById: ReadonlyMap<string, SmartListAreaInput>;
  laterProjectIds: ReadonlySet<string>;
  tagSubtreeById: ReadonlyMap<string, ReadonlySet<string>>;
  effectiveTagIdsByTaskId: ReadonlyMap<string, ReadonlySet<string>>;
  blockedTaskIds: ReadonlySet<string>;
  blockingTaskIds: ReadonlySet<string>;
  incompleteSubtaskTaskIds: ReadonlySet<string>;
  attachmentTaskIds: ReadonlySet<string>;
}

function extractTagIds(entity: {
  tagIds?: readonly string[];
  tags?: ReadonlyArray<{ id: string }>;
}): readonly string[] {
  if (entity.tagIds) return entity.tagIds;
  if (entity.tags) return entity.tags.map((t) => t.id);
  return [];
}

function buildTagSubtrees(tags: readonly SmartListTagInput[]): Map<string, Set<string>> {
  const childrenByParent = new Map<string, string[]>();
  for (const tag of tags) {
    if (tag.parentId) {
      const list = childrenByParent.get(tag.parentId);
      if (list) list.push(tag.id);
      else childrenByParent.set(tag.parentId, [tag.id]);
    }
  }
  const subtrees = new Map<string, Set<string>>();
  for (const tag of tags) {
    const visited = new Set<string>([tag.id]);
    const stack = [tag.id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      const kids = childrenByParent.get(cur);
      if (!kids) continue;
      for (const kid of kids) {
        if (!visited.has(kid)) {
          visited.add(kid);
          stack.push(kid);
        }
      }
    }
    subtrees.set(tag.id, visited);
  }
  return subtrees;
}

/**
 * Precomputes lookup structures once so evaluating N Smart Lists (e.g. sidebar counts)
 * runs in O(tasks * conditions) without repeated per-list graph or tag traversals.
 */
export function createSmartListEvalIndex<T extends SmartListTaskInput>(
  ctx: SmartListEvalContext<T>,
): SmartListEvalIndex<T> {
  const legacyTimeZone = ctx.legacyTimeZone ?? 'UTC';
  const taskDependenciesEnabled = ctx.taskDependenciesEnabled ?? false;
  const projectById = new Map<string, SmartListProjectInput>();
  const laterProjectIds = new Set<string>();
  for (const project of ctx.projects) {
    projectById.set(project.id, project);
    if (
      isLaterProject(
        {
          status: project.status,
          trashedAt: project.trashedAt ?? null,
          start: project.start,
          scheduledDate: project.scheduledDate ?? null,
        },
        ctx.todayKey,
        legacyTimeZone,
      )
    ) {
      laterProjectIds.add(project.id);
    }
  }

  const areaById = new Map<string, SmartListAreaInput>();
  for (const area of ctx.areas) {
    areaById.set(area.id, area);
  }

  const tagSubtreeById = buildTagSubtrees(ctx.tags);

  const activeTasks: T[] = [];
  const activeTaskIdSet = new Set<string>();
  for (const task of ctx.tasks) {
    if (task.status === TaskStatus.ACTIVE && task.trashedAt == null) {
      activeTasks.push(task);
      activeTaskIdSet.add(task.id);
    }
  }

  const effectiveTagIdsByTaskId = new Map<string, Set<string>>();
  const blockedTaskIds = new Set<string>();
  const blockingTaskIds = new Set<string>();
  const incompleteSubtaskTaskIds = new Set<string>(ctx.incompleteSubtaskTaskIds ?? []);
  const attachmentTaskIds = new Set<string>(ctx.attachmentTaskIds ?? []);

  for (const task of activeTasks) {
    // Effective Tags: own ∪ project ∪ area (direct or via project)
    const effTags = new Set<string>(extractTagIds(task));
    const project = task.projectId ? projectById.get(task.projectId) : undefined;
    if (project) {
      for (const id of extractTagIds(project)) effTags.add(id);
    }
    const resolvedAreaId = project?.areaId ?? task.areaId ?? null;
    const area = resolvedAreaId ? areaById.get(resolvedAreaId) : undefined;
    if (area) {
      for (const id of extractTagIds(area)) effTags.add(id);
    }
    effectiveTagIdsByTaskId.set(task.id, effTags);

    // Dependencies: active predecessors block this task and are themselves blocking
    if (task.blockedBy && task.blockedBy.length > 0) {
      let blocked = false;
      for (const ref of task.blockedBy) {
        if (isDependencyActive(ref)) {
          blocked = true;
          blockingTaskIds.add(ref.id);
        }
      }
      if (blocked) blockedTaskIds.add(task.id);
    } else if (task.blockedByIds && task.blockedByIds.length > 0) {
      let blocked = false;
      for (const predId of task.blockedByIds) {
        if (activeTaskIdSet.has(predId)) {
          blocked = true;
          blockingTaskIds.add(predId);
        }
      }
      if (blocked) blockedTaskIds.add(task.id);
    }

    // Subtasks & Attachments fallback from inline task fields
    if (
      task.hasIncompleteSubtasks === true ||
      (task.subtaskIncompleteCount ?? 0) > 0 ||
      (task.subtasks?.some((s) => s.status === TaskStatus.ACTIVE) ?? false)
    ) {
      incompleteSubtaskTaskIds.add(task.id);
    }
    if (
      task.hasAttachments === true ||
      (task.attachmentCount ?? 0) > 0 ||
      (task.attachments?.length ?? 0) > 0
    ) {
      attachmentTaskIds.add(task.id);
    }
  }

  return {
    todayKey: ctx.todayKey,
    tomorrowKey: addCalendarDays(ctx.todayKey, 1),
    legacyTimeZone,
    taskDependenciesEnabled,
    activeTasks,
    projectById,
    areaById,
    laterProjectIds,
    tagSubtreeById,
    effectiveTagIdsByTaskId,
    blockedTaskIds,
    blockingTaskIds,
    incompleteSubtaskTaskIds,
    attachmentTaskIds,
  };
}

function taskHasTagSubtree(
  effTags: ReadonlySet<string>,
  tagId: string,
  tagSubtreeById: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const subtree = tagSubtreeById.get(tagId);
  if (!subtree) {
    // Deleted or unknown Tag ID never matches (preserving dangling-reference contract).
    return false;
  }
  for (const id of subtree) {
    if (effTags.has(id)) return true;
  }
  return false;
}

function evaluateCondition<T extends SmartListTaskInput>(
  cond: SmartListCondition,
  task: T,
  index: SmartListEvalIndex<T>,
): boolean {
  switch (cond.field) {
    case 'tags': {
      const effTags = index.effectiveTagIdsByTaskId.get(task.id) ?? new Set<string>();
      if (cond.op === 'isEmpty') return effTags.size === 0;
      const targetIds = cond.tagIds ?? [];
      if (targetIds.length === 0) return cond.op === 'hasNone';
      if (cond.op === 'hasAny') {
        return targetIds.some((id) => taskHasTagSubtree(effTags, id, index.tagSubtreeById));
      }
      if (cond.op === 'hasAll') {
        return targetIds.every((id) => taskHasTagSubtree(effTags, id, index.tagSubtreeById));
      }
      // hasNone
      return !targetIds.some((id) => taskHasTagSubtree(effTags, id, index.tagSubtreeById));
    }

    case 'start': {
      const hit = cond.values.includes(task.start as Start);
      return cond.op === 'is' ? hit : !hit;
    }

    case 'later': {
      if (cond.op === 'isLaterItem' || cond.op === 'isNotLaterItem') {
        const later = isLaterTask(
          {
            status: task.status,
            trashedAt: task.trashedAt ?? null,
            start: task.start,
            scheduledDate: task.scheduledDate ?? null,
          },
          index.todayKey,
          index.legacyTimeZone,
        );
        return cond.op === 'isLaterItem' ? later : !later;
      }
      const inLaterProj = task.projectId != null && index.laterProjectIds.has(task.projectId);
      return cond.op === 'inLaterProject' ? inLaterProj : !inLaterProj;
    }

    case 'scheduledDate': {
      const raw = task.scheduledDate ?? null;
      if (cond.op === 'hasDate') return raw != null;
      if (cond.op === 'noDate') return raw == null;
      if (raw == null) return false;
      const key = calendarDateKey(raw, index.legacyTimeZone);
      switch (cond.op) {
        case 'today':
          return key === index.todayKey;
        case 'tomorrow':
          return key === index.tomorrowKey;
        case 'past':
          return key < index.todayKey;
        case 'nextDays': {
          const end = addCalendarDays(index.todayKey, cond.days ?? 0);
          return key >= index.todayKey && key <= end;
        }
        case 'pastDays': {
          const start = addCalendarDays(index.todayKey, -(cond.days ?? 0));
          return key >= start && key <= index.todayKey;
        }
        case 'before':
          return cond.date != null && key < cond.date;
        case 'after':
          return cond.date != null && key > cond.date;
        case 'on':
          return cond.date != null && key === cond.date;
      }
    }

    case 'dueDate': {
      const raw = task.dueDate ?? null;
      if (cond.op === 'hasDate') return raw != null;
      if (cond.op === 'noDate') return raw == null;
      if (raw == null) return false;
      const key = calendarDateKey(raw, index.legacyTimeZone);
      switch (cond.op) {
        case 'today':
          return key === index.todayKey;
        case 'overdue':
          return key < index.todayKey;
        case 'nextDays': {
          const end = addCalendarDays(index.todayKey, cond.days ?? 0);
          return key >= index.todayKey && key <= end;
        }
        case 'before':
          return cond.date != null && key < cond.date;
        case 'after':
          return cond.date != null && key > cond.date;
        case 'on':
          return cond.date != null && key === cond.date;
      }
    }

    case 'container': {
      const project = task.projectId ? index.projectById.get(task.projectId) : undefined;
      const resolvedAreaId = project?.areaId ?? task.areaId ?? null;
      if (cond.op === 'unfiled') {
        return task.projectId == null && task.areaId == null;
      }
      if (cond.op === 'filed') {
        return task.projectId != null || task.areaId != null;
      }
      if (cond.op === 'inArea' || cond.op === 'notInArea') {
        const ids = cond.areaIds ?? [];
        const hit =
          resolvedAreaId != null && ids.includes(resolvedAreaId) && index.areaById.has(resolvedAreaId);
        return cond.op === 'inArea' ? hit : !hit;
      }
      const ids = cond.projectIds ?? [];
      const hit =
        task.projectId != null && ids.includes(task.projectId) && index.projectById.has(task.projectId);
      return cond.op === 'inProject' ? hit : !hit;
    }

    case 'attribute': {
      switch (cond.op) {
        case 'hasReminder':
          return typeof task.reminderTime === 'string' && task.reminderTime.length > 0;
        case 'noReminder':
          return !task.reminderTime;
        case 'hasRepeatRule':
          return task.repeatRule != null;
        case 'noRepeatRule':
          return task.repeatRule == null;
        case 'hasIncompleteSubtasks':
          return index.incompleteSubtaskTaskIds.has(task.id);
        case 'noIncompleteSubtasks':
          return !index.incompleteSubtaskTaskIds.has(task.id);
        case 'hasAttachments':
          return index.attachmentTaskIds.has(task.id);
        case 'noAttachments':
          return !index.attachmentTaskIds.has(task.id);
        case 'hasNotes':
          return typeof task.notes === 'string' && task.notes.trim().length > 0;
        case 'noNotes':
          return !task.notes || task.notes.trim().length === 0;
      }
    }

    case 'text': {
      const needle = cond.query.trim().toLowerCase();
      if (!needle) return true;
      const hay = `${task.title}\n${task.notes ?? ''}`.toLowerCase();
      const hit = hay.includes(needle);
      return cond.op === 'contains' ? hit : !hit;
    }

    case 'dependency': {
      // When taskDependencies feature is off, dependency conditions act as unblocked / non-blocking.
      const isBlocked = index.taskDependenciesEnabled && index.blockedTaskIds.has(task.id);
      const isBlocking = index.taskDependenciesEnabled && index.blockingTaskIds.has(task.id);
      if (cond.op === 'blocked') return isBlocked;
      if (cond.op === 'unblocked') return !isBlocked;
      return isBlocking;
    }
  }
}

export function evaluateSmartListRuleGroup<T extends SmartListTaskInput>(
  group: SmartListRuleGroup,
  task: T,
  index: SmartListEvalIndex<T>,
): boolean {
  if (group.children.length === 0) return true;
  const evalNode = (node: SmartListRuleNode): boolean =>
    node.type === 'group'
      ? evaluateSmartListRuleGroup(node, task, index)
      : evaluateCondition(node, task, index);

  if (group.combinator === 'AND') {
    return group.children.every(evalNode);
  }
  if (group.combinator === 'OR') {
    return group.children.some(evalNode);
  }
  // NOT: true iff none of the children match
  return !group.children.some(evalNode);
}

/** Evaluates one Smart List against a precomputed index and returns matching active tasks. */
export function evaluateSmartList<T extends SmartListTaskInput>(
  rules: SmartListRuleGroup,
  index: SmartListEvalIndex<T>,
): T[] {
  return index.activeTasks.filter((task) => evaluateSmartListRuleGroup(rules, task, index));
}

/** Batch-evaluates match counts for multiple Smart Lists using a single precomputed index. */
export function evaluateSmartLists<T extends SmartListTaskInput>(
  lists: ReadonlyArray<{ id: string; rules: SmartListRuleGroup }>,
  index: SmartListEvalIndex<T>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const list of lists) {
    let count = 0;
    for (const task of index.activeTasks) {
      if (evaluateSmartListRuleGroup(list.rules, task, index)) count += 1;
    }
    counts[list.id] = count;
  }
  return counts;
}

// --- Starter Presets ---

export interface SmartListPreset {
  readonly id: 'dueSoon' | 'overdue' | 'unfiled' | 'withReminders';
  readonly titleKey: string;
  readonly icon: SmartListIcon;
  readonly color: SmartListColor;
  readonly rules: SmartListRuleGroup;
}

export const SMART_LIST_PRESETS: readonly SmartListPreset[] = [
  {
    id: 'dueSoon',
    titleKey: 'smartList:presetDueSoon',
    icon: 'clock',
    color: 'amber',
    rules: {
      type: 'group',
      combinator: 'OR',
      children: [
        { type: 'condition', field: 'dueDate', op: 'overdue' },
        { type: 'condition', field: 'dueDate', op: 'nextDays', days: 7 },
      ],
    },
  },
  {
    id: 'overdue',
    titleKey: 'smartList:presetOverdue',
    icon: 'flag',
    color: 'pink',
    rules: {
      type: 'group',
      combinator: 'AND',
      children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
    },
  },
  {
    id: 'unfiled',
    titleKey: 'smartList:presetUnfiled',
    icon: 'inbox',
    color: 'slate',
    rules: {
      type: 'group',
      combinator: 'AND',
      children: [
        { type: 'condition', field: 'container', op: 'unfiled' },
        { type: 'condition', field: 'start', op: 'isNot', values: [Start.INBOX] },
      ],
    },
  },
  {
    id: 'withReminders',
    titleKey: 'smartList:presetWithReminders',
    icon: 'zap',
    color: 'blue',
    rules: {
      type: 'group',
      combinator: 'AND',
      children: [{ type: 'condition', field: 'attribute', op: 'hasReminder' }],
    },
  },
] as const;
