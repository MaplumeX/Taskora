import { QueryClient } from '@tanstack/react-query';
import { HeadingStatus, ProjectStatus, ProjectViewMode, Start, TaskStatus } from '@taskora/shared';
import type {
  AreaResponseDto,
  ChangeEvent,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  SubtaskResponseDto,
  TagResponseDto,
  TaskResponseDto,
} from '@taskora/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { taskKeys } from '@/hooks/useTasks';
import { projectKeys } from '@/hooks/useProjects';
import { applyChangeEvents, dedupeEvents, EventStreamApplier } from './event-applier';

function makeTask(overrides: Partial<TaskResponseDto> = {}): TaskResponseDto {
  return {
    id: 'task-1',
    title: 'Task',
    notes: null,
    scheduledDate: null,
    start: Start.INBOX,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const event = (
  entity: ChangeEvent['entity'],
  id: string,
  action: ChangeEvent['action'],
  data?: unknown,
  seq = 1,
): ChangeEvent => ({ entity, id, action, seq, data: data as never });

describe('dedupeEvents', () => {
  it('merges created+updated into created with the freshest payload', () => {
    const merged = dedupeEvents([
      event('task', 't1', 'created', { title: 'first' }),
      event('task', 't1', 'updated', { title: 'second' }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].action).toBe('created');
    expect(merged[0].data?.title).toBe('second');
  });

  it('merges updated+deleted into deleted without payload', () => {
    const merged = dedupeEvents([
      event('task', 't1', 'updated', { title: 'x' }),
      event('task', 't1', 'deleted'),
    ]);
    expect(merged).toEqual([expect.objectContaining({ action: 'deleted', id: 't1' })]);
    expect(merged[0].data).toBeUndefined();
  });

  it('drops created+deleted pairs', () => {
    const merged = dedupeEvents([
      event('task', 't1', 'created', { title: 'x' }),
      event('task', 't1', 'deleted'),
    ]);
    expect(merged).toEqual([]);
  });

  it('keeps unrelated entities separate', () => {
    const merged = dedupeEvents([
      event('task', 't1', 'created', { title: 'x' }),
      event('area', 'a1', 'created', { title: 'y' }),
    ]);
    expect(merged).toHaveLength(2);
  });
});

describe('applyChangeEvents — CANCELLED 口径（spec: task-cancelled）', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    queryClient = new QueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it('a cancelled task leaves every active view and lands in logbook', () => {
    const todayTask = makeTask({
      start: Start.ANYTIME,
      scheduledDate: '2026-01-01T00:00:00.000Z',
    });
    queryClient.setQueryData(taskKeys.list({ view: 'today' }), [todayTask]);
    queryClient.setQueryData(taskKeys.list({ view: 'inbox' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'anytime' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'someday' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'logbook' }), []);

    const cancelled = {
      ...todayTask,
      status: TaskStatus.CANCELLED,
      completedAt: '2026-01-02T00:00:00.000Z',
    };
    applyChangeEvents(queryClient, [event('task', 'task-1', 'updated', cancelled)]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'today' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'inbox' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'anytime' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'someday' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'logbook' }))).toEqual(
      [cancelled],
    );
  });

  it('a cancelled task matches the q + completed=true search list (settled whitelist)', () => {
    const cancelled = makeTask({
      status: TaskStatus.CANCELLED,
      completedAt: '2026-01-02T00:00:00.000Z',
      title: 'Learn Japanese',
    });
    queryClient.setQueryData(taskKeys.list({ q: 'japanese', completed: true }), []);
    // default（completed 未传）只含 ACTIVE
    queryClient.setQueryData(taskKeys.list({ q: 'japanese' }), []);

    applyChangeEvents(queryClient, [event('task', 'task-1', 'updated', cancelled)]);

    expect(
      queryClient.getQueryData<TaskResponseDto[]>(
        taskKeys.list({ q: 'japanese', completed: true }),
      ),
    ).toEqual([cancelled]);
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ q: 'japanese' }))).toEqual(
      [],
    );
  });

  it('an uncancelled task leaves logbook and re-enters the active view', () => {
    const cancelled = makeTask({
      status: TaskStatus.CANCELLED,
      completedAt: '2026-01-02T00:00:00.000Z',
    });
    queryClient.setQueryData(taskKeys.list({ view: 'logbook' }), [cancelled]);
    queryClient.setQueryData(taskKeys.list({ view: 'inbox' }), []);

    const active = makeTask({ status: TaskStatus.ACTIVE, completedAt: null });
    applyChangeEvents(queryClient, [event('task', 'task-1', 'updated', active)]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'logbook' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'inbox' }))).toEqual([
      active,
    ]);
  });
});

describe('applyChangeEvents', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    queryClient = new QueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it('upserts a created task into matching lists and skips others', () => {
    const inboxTask = makeTask();
    queryClient.setQueryData(taskKeys.list({ view: 'inbox' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'today' }), []);

    applyChangeEvents(queryClient, [event('task', 'task-1', 'created', inboxTask)]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'inbox' }))).toEqual([
      inboxTask,
    ]);
    // today requires a scheduledDate
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'today' }))).toEqual(
      [],
    );
  });

  it('moves a task between lists when its fields change (complete → logbook)', () => {
    const todayTask = makeTask({
      id: 'task-1',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-01T00:00:00.000Z',
    });
    queryClient.setQueryData(taskKeys.list({ view: 'today' }), [todayTask]);
    queryClient.setQueryData(taskKeys.list({ view: 'logbook' }), []);

    const completed = {
      ...todayTask,
      status: TaskStatus.COMPLETED,
      completedAt: '2026-01-02T00:00:00.000Z',
    };
    applyChangeEvents(queryClient, [event('task', 'task-1', 'updated', completed)]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'today' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'logbook' }))).toEqual(
      [completed],
    );
  });

  it('respects plain (non-view) list filters: projectId and default active-only', () => {
    const task = makeTask({ id: 'task-1', projectId: 'p1' });
    queryClient.setQueryData(taskKeys.list({ projectId: 'p1' }), []);
    queryClient.setQueryData(taskKeys.list({ projectId: 'p2' }), []);
    queryClient.setQueryData(taskKeys.list(), []);
    queryClient.setQueryData(taskKeys.list({ completed: true }), []);

    applyChangeEvents(queryClient, [event('task', 'task-1', 'created', task)]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ projectId: 'p1' }))).toEqual(
      [task],
    );
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ projectId: 'p2' }))).toEqual(
      [],
    );
    // Default list (no filters): active non-trashed tasks.
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list())).toEqual([task]);
    // completed=true list also holds active tasks.
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ completed: true }))).toEqual(
      [task],
    );
  });

  it('removes a deleted task from all lists and clears its detail', () => {
    const task = makeTask();
    queryClient.setQueryData(taskKeys.list({ view: 'inbox' }), [task]);
    queryClient.setQueryData(taskKeys.detail('task-1'), { ...task, subtasks: [] });

    applyChangeEvents(queryClient, [event('task', 'task-1', 'deleted')]);

    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ view: 'inbox' }))).toEqual(
      [],
    );
    expect(queryClient.getQueryData(taskKeys.detail('task-1'))).toBeUndefined();
  });

  it('merges task detail updates while preserving cached subtasks', () => {
    const subtasks: SubtaskResponseDto[] = [
      {
        id: 'st-1',
        title: 'Step',
        status: TaskStatus.ACTIVE,
        completedAt: null,
        taskId: 'task-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    queryClient.setQueryData(taskKeys.detail('task-1'), { ...makeTask(), subtasks });

    applyChangeEvents(queryClient, [
      event('task', 'task-1', 'updated', makeTask({ title: 'New' })),
    ]);

    const detail = queryClient.getQueryData<TaskResponseDto>(taskKeys.detail('task-1'));
    expect(detail?.title).toBe('New');
    expect(detail?.subtasks).toEqual(subtasks);
  });

  it('never creates a detail cache from a list payload', () => {
    applyChangeEvents(queryClient, [event('task', 'task-1', 'created', makeTask())]);
    expect(queryClient.getQueryData(taskKeys.detail('task-1'))).toBeUndefined();
  });

  it('applies subtask events to the parent task detail', () => {
    const detail = { ...makeTask(), subtasks: [] as SubtaskResponseDto[] };
    queryClient.setQueryData(taskKeys.detail('task-1'), detail);

    const subtask: SubtaskResponseDto = {
      id: 'st-1',
      title: 'Step',
      status: TaskStatus.ACTIVE,
      completedAt: null,
      taskId: 'task-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    applyChangeEvents(queryClient, [event('subtask', 'st-1', 'created', subtask)]);
    expect(queryClient.getQueryData<TaskResponseDto>(taskKeys.detail('task-1'))?.subtasks).toEqual([
      subtask,
    ]);

    applyChangeEvents(queryClient, [
      event('subtask', 'st-1', 'updated', { ...subtask, status: TaskStatus.COMPLETED }),
    ]);
    expect(
      queryClient.getQueryData<TaskResponseDto>(taskKeys.detail('task-1'))?.subtasks?.[0]?.status,
    ).toBe('COMPLETED');

    // Deleted subtasks carry only an id — task details are invalidated.
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    applyChangeEvents(queryClient, [event('subtask', 'st-1', 'deleted')]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['task'] });
    spy.mockRestore();
  });

  it('upserts projects, areas, tags and tag groups into their lists', () => {
    const project: ProjectResponseDto = {
      id: 'p1',
      title: 'P',
      notes: null,
      areaId: null,
      status: ProjectStatus.ACTIVE,
      start: Start.ANYTIME,
      taskTotalCount: 0,
      taskCompletedCount: 0,
      scheduledDate: null,
      dueDate: null,
      completedAt: null,
      trashedAt: null,
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const area: AreaResponseDto = {
      id: 'a1',
      title: 'A',
      notes: null,
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const tag: TagResponseDto = {
      id: 'g1',
      title: 'T',
      color: '#3B82F6',
      parentId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    queryClient.setQueryData(['projects'], []);
    queryClient.setQueryData(['areas'], []);
    queryClient.setQueryData(['tags'], []);

    applyChangeEvents(queryClient, [
      event('project', 'p1', 'created', project),
      event('area', 'a1', 'created', area),
      event('tag', 'g1', 'created', tag),
    ]);

    expect(queryClient.getQueryData<ProjectResponseDto[]>(['projects'])).toEqual([project]);
    expect(queryClient.getQueryData<AreaResponseDto[]>(['areas'])).toEqual([area]);
    expect(queryClient.getQueryData<TagResponseDto[]>(['tags'])).toEqual([tag]);

    applyChangeEvents(queryClient, [
      event('project', 'p1', 'deleted'),
      event('area', 'a1', 'deleted'),
      event('tag', 'g1', 'deleted'),
    ]);
    expect(queryClient.getQueryData<ProjectResponseDto[]>(['projects'])).toEqual([]);
    expect(queryClient.getQueryData<AreaResponseDto[]>(['areas'])).toEqual([]);
    expect(queryClient.getQueryData<TagResponseDto[]>(['tags'])).toEqual([]);
  });

  it('invalidates feed once per batch for task events', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(taskKeys.list(), []);

    applyChangeEvents(queryClient, [
      event('task', 't1', 'created', makeTask({ id: 't1' })),
      event('task', 't2', 'created', makeTask({ id: 't2' })),
    ]);

    const countCalls = (root: string) =>
      spy.mock.calls.filter(([arg]) => {
        const key = (arg as { queryKey: readonly unknown[] }).queryKey;
        return key[0] === root;
      }).length;
    expect(countCalls('feed')).toBe(1);
    spy.mockRestore();
  });

  it('invalidates tag-embedding caches when a tag changes', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(['tags'], []);

    const tag: TagResponseDto = {
      id: 'g1',
      title: 'Renamed',
      color: '#3B82F6',
      parentId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    applyChangeEvents(queryClient, [event('tag', 'g1', 'updated', tag)]);

    const invalidatedRoots = new Set(
      spy.mock.calls.map(([arg]) => (arg as { queryKey: readonly unknown[] }).queryKey[0]),
    );
    // Tasks/projects/areas/feed all embed tag chips.
    expect(invalidatedRoots).toEqual(new Set(['tasks', 'projects', 'areas', 'feed']));
    spy.mockRestore();
  });

  it('filters project headings by project and archive flag', () => {
    const heading: ProjectHeadingResponseDto = {
      id: 'h1',
      projectId: 'p1',
      title: 'H',
      status: HeadingStatus.ACTIVE,
      completedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const activeKey = ['project-headings', { projectId: 'p1', includeArchived: false }];
    const archivedKey = ['project-headings', { projectId: 'p1', includeArchived: true }];
    const otherKey = ['project-headings', { projectId: 'p2', includeArchived: false }];
    queryClient.setQueryData(activeKey, []);
    queryClient.setQueryData(archivedKey, []);
    queryClient.setQueryData(otherKey, []);

    applyChangeEvents(queryClient, [event('project-heading', 'h1', 'created', heading)]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(activeKey)).toEqual([heading]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(archivedKey)).toEqual([heading]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(otherKey)).toEqual([]);

    // Archived heading leaves the non-archived list but stays in the other.
    const archived = { ...heading, status: HeadingStatus.COMPLETED };
    applyChangeEvents(queryClient, [event('project-heading', 'h1', 'updated', archived)]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(activeKey)).toEqual([]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(archivedKey)).toEqual([archived]);

    applyChangeEvents(queryClient, [event('project-heading', 'h1', 'deleted')]);
    expect(queryClient.getQueryData<ProjectHeadingResponseDto[]>(archivedKey)).toEqual([]);
  });

  it('re-sorts upserted task lists by the server ordering (Position)', () => {
    const older = makeTask({ id: 't-old', position: 'a5' });
    const newer = makeTask({ id: 't-new', position: 'a4' });
    queryClient.setQueryData(taskKeys.list(), [older]);

    applyChangeEvents(queryClient, [event('task', 't-new', 'created', newer)]);
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list())).toEqual([newer, older]);
  });
});

describe('EventStreamApplier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces events pushed within the window into one apply', () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'setQueryData');
    queryClient.setQueryData(taskKeys.list(), []);

    const applier = new EventStreamApplier(queryClient, 50);
    applier.push(event('task', 't1', 'created', makeTask({ id: 't1' })));
    applier.push(event('task', 't2', 'created', makeTask({ id: 't2' })));
    applier.push(event('task', 't3', 'created', makeTask({ id: 't3' })));

    // Nothing applied before the window elapses: one batch, applied at
    // once — React Query batches the notifications into a single render.
    expect(queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list())).toEqual([]);
    spy.mockClear();

    vi.advanceTimersByTime(50);

    const list = queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list());
    expect(list?.map((t) => t.id).sort()).toEqual(['t1', 't2', 't3']);
  });
});

describe('applyChangeEvents — 稍后项目（spec: later-projects）', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    queryClient = new QueryClient();
  });
  afterEach(() => {
    queryClient.clear();
  });

  const makeProject = (overrides: Partial<ProjectResponseDto> = {}): ProjectResponseDto => ({
    id: 'p1',
    title: 'P',
    notes: null,
    areaId: null,
    status: ProjectStatus.ACTIVE,
    start: Start.SOMEDAY,
    taskTotalCount: 0,
    taskCompletedCount: 0,
    scheduledDate: null,
    dueDate: null,
    completedAt: null,
    trashedAt: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  it('稍后项目内的任务不进 Anytime 列表，但仍进项目列表', () => {
    queryClient.setQueryData(projectKeys.all, [makeProject()]);
    queryClient.setQueryData(taskKeys.list({ view: 'anytime' }), []);
    queryClient.setQueryData(taskKeys.list({ projectId: 'p1' }), []);

    applyChangeEvents(queryClient, [
      event('task', 't1', 'created', makeTask({ id: 't1', projectId: 'p1', start: Start.ANYTIME })),
    ]);

    expect(queryClient.getQueryData(taskKeys.list({ view: 'anytime' }))).toEqual([]);
    expect(
      queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ projectId: 'p1' })),
    ).toHaveLength(1);
  });

  it('项目变更使 Anytime / Someday 任务列表失效，其他任务列表不受影响', () => {
    queryClient.setQueryData(taskKeys.list({ view: 'anytime' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'someday' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'today' }), []);

    applyChangeEvents(queryClient, [event('project', 'p1', 'updated', makeProject())]);

    const invalidated = (params: object) =>
      queryClient.getQueryState(taskKeys.list(params))?.isInvalidated;
    expect(invalidated({ view: 'anytime' })).toBe(true);
    expect(invalidated({ view: 'someday' })).toBe(true);
    expect(invalidated({ view: 'today' })).toBe(false);
  });
});

describe('applyChangeEvents — 有效 Tag（ADR 2026-10-01-effective-tags）', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    queryClient = new QueryClient();
  });
  afterEach(() => {
    queryClient.clear();
  });

  const tag = { id: 'work', title: 'Work', color: '#3B82F6' } as TagResponseDto;

  it('任务继承所属 Project 的 Tag，进入 tagId 列表', () => {
    queryClient.setQueryData(projectKeys.all, [
      { id: 'p1', areaId: null, tags: [tag] } as unknown as ProjectResponseDto,
    ]);
    queryClient.setQueryData(taskKeys.list({ tagId: 'work' }), []);

    applyChangeEvents(queryClient, [
      event('task', 't1', 'created', makeTask({ id: 't1', projectId: 'p1', start: Start.ANYTIME })),
    ]);

    expect(
      queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ tagId: 'work' })),
    ).toHaveLength(1);
  });

  it('任务继承所属 Area 的 Tag', () => {
    queryClient.setQueryData(['areas'], [{ id: 'a1', tags: [tag] } as unknown as AreaResponseDto]);
    queryClient.setQueryData(taskKeys.list({ tagId: 'work' }), []);

    applyChangeEvents(queryClient, [
      event('task', 't1', 'created', makeTask({ id: 't1', areaId: 'a1', start: Start.ANYTIME })),
    ]);

    expect(
      queryClient.getQueryData<TaskResponseDto[]>(taskKeys.list({ tagId: 'work' })),
    ).toHaveLength(1);
  });

  it('Project / Area 变更使 tagId 任务列表失效', () => {
    queryClient.setQueryData(taskKeys.list({ tagId: 'work' }), []);
    queryClient.setQueryData(taskKeys.list({ view: 'today' }), []);

    applyChangeEvents(queryClient, [
      event('area', 'a1', 'updated', { id: 'a1', tags: [] } as unknown as AreaResponseDto),
    ]);

    const invalidated = (params: object) =>
      queryClient.getQueryState(taskKeys.list(params))?.isInvalidated;
    expect(invalidated({ tagId: 'work' })).toBe(true);
    expect(invalidated({ view: 'today' })).toBe(false);
  });
});

describe('applyChangeEvents — 项目进度计数合并', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    queryClient = new QueryClient();
  });
  afterEach(() => {
    queryClient.clear();
  });

  const makeProject = (overrides: Partial<ProjectResponseDto> = {}): ProjectResponseDto => ({
    id: 'p1',
    title: 'P',
    notes: null,
    areaId: null,
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    viewMode: ProjectViewMode.LIST,
    taskTotalCount: 5,
    taskCompletedCount: 3,
    scheduledDate: null,
    dueDate: null,
    completedAt: null,
    trashedAt: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  const withoutCounts = (project: ProjectResponseDto): Partial<ProjectResponseDto> =>
    Object.fromEntries(
      Object.entries(project).filter(
        ([key]) => key !== 'taskTotalCount' && key !== 'taskCompletedCount',
      ),
    );

  it('preserves cached taskTotalCount and taskCompletedCount when an updated project event omits them', () => {
    const cached = makeProject();
    queryClient.setQueryData(projectKeys.all, [cached]);
    queryClient.setQueryData(projectKeys.detail('p1'), cached);

    const partial = withoutCounts(makeProject({ viewMode: ProjectViewMode.BOARD }));
    applyChangeEvents(queryClient, [event('project', 'p1', 'updated', partial)]);

    expect(queryClient.getQueryData<ProjectResponseDto[]>(projectKeys.all)?.[0]).toMatchObject({
      viewMode: ProjectViewMode.BOARD,
      taskTotalCount: 5,
      taskCompletedCount: 3,
    });
    expect(queryClient.getQueryData<ProjectResponseDto>(projectKeys.detail('p1'))).toMatchObject({
      viewMode: ProjectViewMode.BOARD,
      taskTotalCount: 5,
      taskCompletedCount: 3,
    });
  });

  it('defaults missing counts to 0 for a created project with no cached entry', () => {
    queryClient.setQueryData(projectKeys.all, []);

    const partial = withoutCounts(makeProject({ id: 'p-new' }));
    applyChangeEvents(queryClient, [event('project', 'p-new', 'created', partial)]);

    expect(queryClient.getQueryData<ProjectResponseDto[]>(projectKeys.all)?.[0]).toMatchObject({
      id: 'p-new',
      taskTotalCount: 0,
      taskCompletedCount: 0,
    });
  });

  it('updates both list and detail caches when incoming project event includes finite numeric counts', () => {
    const cached = makeProject({ taskTotalCount: 5, taskCompletedCount: 3 });
    queryClient.setQueryData(projectKeys.all, [cached]);
    queryClient.setQueryData(projectKeys.detail('p1'), cached);

    const incoming = makeProject({
      viewMode: ProjectViewMode.GRAPH,
      taskTotalCount: 8,
      taskCompletedCount: 4,
    });
    applyChangeEvents(queryClient, [event('project', 'p1', 'updated', incoming)]);

    expect(queryClient.getQueryData<ProjectResponseDto[]>(projectKeys.all)?.[0]).toMatchObject({
      viewMode: ProjectViewMode.GRAPH,
      taskTotalCount: 8,
      taskCompletedCount: 4,
    });
    expect(queryClient.getQueryData<ProjectResponseDto>(projectKeys.detail('p1'))).toMatchObject({
      viewMode: ProjectViewMode.GRAPH,
      taskTotalCount: 8,
      taskCompletedCount: 4,
    });
  });
});
