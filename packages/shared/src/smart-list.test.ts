import { describe, expect, it } from 'vitest';

import { isFeatureId, resolveFeatureEnabled } from './features';
import { ProjectStatus } from './enums/project.enum';
import { Start, TaskStatus } from './enums/task.enum';
import {
  SMART_LIST_MAX_DEPTH,
  SMART_LIST_MAX_NODES,
  SMART_LIST_PRESETS,
  collectSmartListRefIds,
  countSmartListRuleNodes,
  createSmartListEvalIndex,
  defaultSmartListRules,
  evaluateSmartList,
  evaluateSmartLists,
  normalizeSmartListRules,
  remapSmartListRuleIds,
  type SmartListAreaInput,
  type SmartListProjectInput,
  type SmartListRuleGroup,
  type SmartListTagInput,
  type SmartListTaskInput,
} from './smart-list';

const TODAY = '2026-12-16';

const AREAS: SmartListAreaInput[] = [
  { id: 'area-work', title: 'Work', position: 'a0', tagIds: ['tag-work'] },
  { id: 'area-life', title: 'Life', position: 'a1', tagIds: [] },
];

const PROJECTS: SmartListProjectInput[] = [
  {
    id: 'proj-q4',
    title: 'Q4 Launch',
    areaId: 'area-work',
    status: ProjectStatus.ACTIVE,
    trashedAt: null,
    start: Start.ANYTIME,
    scheduledDate: null,
    position: 'a0',
    tagIds: ['tag-p1'],
  },
  {
    id: 'proj-later',
    title: 'Next Year',
    areaId: 'area-work',
    status: ProjectStatus.ACTIVE,
    trashedAt: null,
    start: Start.SOMEDAY,
    scheduledDate: null,
    position: 'a1',
    tagIds: [],
  },
  {
    id: 'proj-loose',
    title: 'Loose Project',
    areaId: null,
    status: ProjectStatus.ACTIVE,
    trashedAt: null,
    start: Start.ANYTIME,
    scheduledDate: null,
    position: 'a2',
    tagIds: [],
  },
];

const TAGS: SmartListTagInput[] = [
  { id: 'tag-work', parentId: null },
  { id: 'tag-p1', parentId: 'tag-work' },
  { id: 'tag-urgent', parentId: null },
];

const TASKS: SmartListTaskInput[] = [
  {
    id: 't-inbox',
    title: 'Inbox capture',
    notes: 'raw thought',
    start: Start.INBOX,
    status: TaskStatus.ACTIVE,
    trashedAt: null,
    scheduledDate: null,
    dueDate: null,
    reminderTime: null,
    repeatRule: null,
    projectId: null,
    areaId: null,
    position: 'a0',
    createdAt: '2026-12-10T08:00:00.000Z',
    tagIds: [],
  },
  {
    id: 't-today-due',
    title: 'Ship API',
    notes: 'Check schema migration',
    start: Start.ANYTIME,
    status: TaskStatus.ACTIVE,
    trashedAt: null,
    scheduledDate: '2026-12-16T00:00:00.000Z',
    dueDate: '2026-12-18T00:00:00.000Z',
    reminderTime: '09:30',
    repeatRule: null,
    projectId: 'proj-q4',
    areaId: null,
    position: 'a1',
    createdAt: '2026-12-11T08:00:00.000Z',
    tagIds: ['tag-urgent'],
    blockedByIds: [],
    hasIncompleteSubtasks: true,
    hasAttachments: true,
  },
  {
    id: 't-overdue-blocked',
    title: 'Publish release notes',
    notes: null,
    start: Start.ANYTIME,
    status: TaskStatus.ACTIVE,
    trashedAt: null,
    scheduledDate: '2026-12-14T00:00:00.000Z',
    dueDate: '2026-12-15T00:00:00.000Z',
    reminderTime: null,
    repeatRule: { unit: 'week', interval: 1 },
    projectId: 'proj-q4',
    areaId: null,
    position: 'a2',
    createdAt: '2026-12-12T08:00:00.000Z',
    tagIds: [],
    blockedByIds: ['t-today-due'],
  },
  {
    id: 't-later-proj',
    title: 'Plan 2027',
    notes: null,
    start: Start.ANYTIME,
    status: TaskStatus.ACTIVE,
    trashedAt: null,
    scheduledDate: '2026-12-17T00:00:00.000Z',
    dueDate: null,
    reminderTime: null,
    repeatRule: null,
    projectId: 'proj-later',
    areaId: null,
    position: 'a3',
    createdAt: '2026-12-13T08:00:00.000Z',
    tagIds: [],
  },
  {
    id: 't-someday-area',
    title: 'Learn piano',
    notes: null,
    start: Start.SOMEDAY,
    status: TaskStatus.ACTIVE,
    trashedAt: null,
    scheduledDate: null,
    dueDate: null,
    reminderTime: null,
    repeatRule: null,
    projectId: null,
    areaId: 'area-life',
    position: 'a4',
    createdAt: '2026-12-14T08:00:00.000Z',
    tagIds: [],
  },
  {
    id: 't-completed',
    title: 'Done task',
    start: Start.ANYTIME,
    status: TaskStatus.COMPLETED,
    trashedAt: null,
    position: 'a5',
  },
  {
    id: 't-trashed',
    title: 'Trashed task',
    start: Start.ANYTIME,
    status: TaskStatus.ACTIVE,
    trashedAt: '2026-12-15T00:00:00.000Z',
    position: 'a6',
  },
];

describe('smartLists optional feature', () => {
  it('registers smartLists disabled by default', () => {
    expect(isFeatureId('smartLists')).toBe(true);
    expect(resolveFeatureEnabled(undefined, 'smartLists')).toBe(false);
    expect(resolveFeatureEnabled({ smartLists: true }, 'smartLists')).toBe(true);
  });
});

describe('normalizeSmartListRules', () => {
  it('accepts valid nested rule trees and deduplicates IDs', () => {
    const normalized = normalizeSmartListRules({
      type: 'group',
      combinator: 'OR',
      children: [
        { type: 'condition', field: 'dueDate', op: 'overdue' },
        {
          type: 'group',
          combinator: 'AND',
          children: [
            { type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['a', 'a', 'b'] },
            { type: 'condition', field: 'dueDate', op: 'nextDays', days: 7.9 },
          ],
        },
      ],
    });
    expect(normalized).not.toBeNull();
    expect(countSmartListRuleNodes(normalized!)).toBe(5);
    const nested = normalized!.children[1] as SmartListRuleGroup;
    expect(nested.children[0]).toEqual({
      type: 'condition',
      field: 'tags',
      op: 'hasAny',
      tagIds: ['a', 'b'],
    });
    expect(nested.children[1]).toEqual({
      type: 'condition',
      field: 'dueDate',
      op: 'nextDays',
      days: 7,
    });
  });

  it('rejects trees exceeding SMART_LIST_MAX_DEPTH', () => {
    let node: SmartListRuleGroup = defaultSmartListRules();
    for (let i = 0; i < SMART_LIST_MAX_DEPTH; i++) {
      node = { type: 'group', combinator: 'AND', children: [node] };
    }
    expect(normalizeSmartListRules(node)).toBeNull();
  });

  it('rejects trees exceeding SMART_LIST_MAX_NODES', () => {
    const children = Array.from({ length: SMART_LIST_MAX_NODES }, () => ({
      type: 'condition' as const,
      field: 'dueDate' as const,
      op: 'overdue' as const,
    }));
    expect(
      normalizeSmartListRules({ type: 'group', combinator: 'OR', children }),
    ).toBeNull();
  });

  it('rejects malformed dates and unknown operators', () => {
    expect(
      normalizeSmartListRules({
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'before', date: '2026-99-99' }],
      }),
    ).toBeNull();
    expect(
      normalizeSmartListRules({
        type: 'group',
        combinator: 'XOR',
        children: [],
      }),
    ).toBeNull();
  });
});

describe('evaluateSmartList', () => {
  const index = createSmartListEvalIndex({
    todayKey: TODAY,
    taskDependenciesEnabled: true,
    tasks: TASKS,
    projects: PROJECTS,
    areas: AREAS,
    tags: TAGS,
  });

  it('excludes completed and trashed tasks by default', () => {
    const matched = evaluateSmartList(defaultSmartListRules(), index);
    expect(matched.map((t) => t.id)).toEqual([
      't-inbox',
      't-today-due',
      't-overdue-blocked',
      't-later-proj',
      't-someday-area',
    ]);
  });

  it('matches Effective Tags with tag subtree inheritance and dangling IDs safely', () => {
    // tag-work is on area-work, tag-p1 is child of tag-work on proj-q4
    const workTasks = evaluateSmartList(
      {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['tag-work'] }],
      },
      index,
    );
    expect(workTasks.map((t) => t.id)).toEqual(['t-today-due', 't-overdue-blocked', 't-later-proj']);

    // Deleted/unknown tag ID evaluates as unmatched
    const missingTag = evaluateSmartList(
      {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['tag-deleted'] }],
      },
      index,
    );
    expect(missingTag).toEqual([]);

    // NOT containing a deleted tag still matches all active tasks without mutating rules
    const notMissingTag = evaluateSmartList(
      {
        type: 'group',
        combinator: 'NOT',
        children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['tag-deleted'] }],
      },
      index,
    );
    expect(notMissingTag).toHaveLength(5);
  });

  it('evaluates scheduledDate, dueDate, later, container, attributes, text, and dependencies', () => {
    // Nested (overdue OR (due nextDays 3 AND hasReminder)) AND NOT blocked
    const complex: SmartListRuleGroup = {
      type: 'group',
      combinator: 'AND',
      children: [
        {
          type: 'group',
          combinator: 'OR',
          children: [
            { type: 'condition', field: 'dueDate', op: 'overdue' },
            {
              type: 'group',
              combinator: 'AND',
              children: [
                { type: 'condition', field: 'dueDate', op: 'nextDays', days: 3 },
                { type: 'condition', field: 'attribute', op: 'hasReminder' },
              ],
            },
          ],
        },
        { type: 'condition', field: 'dependency', op: 'unblocked' },
      ],
    };
    expect(evaluateSmartList(complex, index).map((t) => t.id)).toEqual(['t-today-due']);

    // Blocking check
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'dependency', op: 'blocking' }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-today-due']);

    // Later project vs later item
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'later', op: 'inLaterProject' }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-later-proj']);

    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'later', op: 'isLaterItem' }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-later-proj', 't-someday-area']);

    // Container inArea includes tasks inside projects of that Area
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'container', op: 'inArea', areaIds: ['area-work'] }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-today-due', 't-overdue-blocked', 't-later-proj']);

    // Text & attributes
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [
            { type: 'condition', field: 'text', op: 'contains', query: 'MIGRATION' },
            { type: 'condition', field: 'attribute', op: 'hasIncompleteSubtasks' },
            { type: 'condition', field: 'attribute', op: 'hasAttachments' },
          ],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-today-due']);

    // scheduledDate past & tomorrow
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'scheduledDate', op: 'past' }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-overdue-blocked']);

    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'scheduledDate', op: 'tomorrow' }],
        },
        index,
      ).map((t) => t.id),
    ).toEqual(['t-later-proj']);
  });

  it('respects taskDependenciesEnabled = false by treating all tasks as unblocked', () => {
    const noDepsIndex = createSmartListEvalIndex({
      todayKey: TODAY,
      taskDependenciesEnabled: false,
      tasks: TASKS,
      projects: PROJECTS,
      areas: AREAS,
      tags: TAGS,
    });
    expect(
      evaluateSmartList(
        {
          type: 'group',
          combinator: 'AND',
          children: [{ type: 'condition', field: 'dependency', op: 'blocked' }],
        },
        noDepsIndex,
      ),
    ).toEqual([]);
  });

  it('batch-evaluates presets via evaluateSmartLists', () => {
    const counts = evaluateSmartLists(
      SMART_LIST_PRESETS.map((p) => ({ id: p.id, rules: p.rules })),
      index,
    );
    expect(counts).toEqual({
      dueSoon: 2,
      overdue: 1,
      unfiled: 0,
      withReminders: 1,
    });
  });
});

describe('remapSmartListRuleIds and collectSmartListRefIds', () => {
  it('remaps referenced IDs while preserving unmapped IDs and collects refs', () => {
    const rules: SmartListRuleGroup = {
      type: 'group',
      combinator: 'AND',
      children: [
        { type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['old-t1', 'dangling-t'] },
        {
          type: 'group',
          combinator: 'OR',
          children: [
            { type: 'condition', field: 'container', op: 'inArea', areaIds: ['old-a1'] },
            { type: 'condition', field: 'container', op: 'inProject', projectIds: ['old-p1'] },
          ],
        },
      ],
    };
    expect(collectSmartListRefIds(rules)).toEqual({
      tagIds: ['old-t1', 'dangling-t'],
      areaIds: ['old-a1'],
      projectIds: ['old-p1'],
    });
    const remapped = remapSmartListRuleIds(rules, {
      tags: new Map([['old-t1', 'new-t1']]),
      areas: new Map([['old-a1', 'new-a1']]),
      projects: new Map([['old-p1', 'new-p1']]),
    });
    expect(collectSmartListRefIds(remapped)).toEqual({
      tagIds: ['new-t1', 'dangling-t'],
      areaIds: ['new-a1'],
      projectIds: ['new-p1'],
    });
  });
});
