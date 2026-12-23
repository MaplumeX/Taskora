import { describe, expect, it } from 'vitest';

import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';
import type {
  AreaResponseDto,
  ProjectResponseDto,
  TagResponseDto,
  TaskResponseDto,
} from '@taskora/shared';

import {
  buildWidgetSnapshot,
  calendarWidgetEventWindow,
  WIDGET_SNAPSHOT_VERSION,
  type WidgetSnapshotLabels,
} from './snapshot';

const LABELS: WidgetSnapshotLabels = {
  today: '今天',
  inbox: '收件箱',
  upcoming: '计划',
  empty: '暂无待办事项',
  signedOut: '打开 Taskora 登录以查看任务',
  missingSource: '此列表已不存在',
  configureTitle: '选择列表',
  sectionBuckets: '视图',
  sectionProjects: '项目',
  sectionAreas: '区域',
  sectionTags: '标签',
  dueToday: '今天',
  dueTomorrow: '明天',
  dueDaysLeft: '还剩 {n} 天',
  dueOverdue: '逾期 {n} 天',
  addTask: '添加任务',
  calendar: '日历',
  calendarToday: '今天',
  calendarPrevious: '上个月',
  calendarNext: '下个月',
};

const NOW = new Date('2026-12-15T04:00:00.000Z'); // 2026-12-15 12:00 Asia/Shanghai

function makeTag(overrides: Partial<TagResponseDto> & { id: string; title: string }): TagResponseDto {
  return {
    color: '#3B82F6',
    position: 'a0',
    parentId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeArea(
  overrides: Partial<AreaResponseDto> & { id: string; title: string },
): AreaResponseDto {
  return {
    notes: null,
    position: 'a0',
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeProject(
  overrides: Partial<ProjectResponseDto> & { id: string; title: string },
): ProjectResponseDto {
  return {
    notes: null,
    areaId: null,
    position: 'a0',
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    scheduledDate: null,
    dueDate: null,
    completedAt: null,
    trashedAt: null,
    repeatRule: null,
    repeatSourceId: null,
    tags: [],
    taskTotalCount: 0,
    taskCompletedCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeTask(
  overrides: Partial<TaskResponseDto> & { id: string; title: string },
): TaskResponseDto {
  return {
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
    position: 'a0',
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('buildWidgetSnapshot', () => {
  it('过滤已了结与 Trash 条目，按 Position 排序，并展开有效 Tag 与嵌套 Tag 祖先', () => {
    const parentTag = makeTag({ id: 'tag-root', title: '工作', position: 'a0' });
    const childTag = makeTag({
      id: 'tag-child',
      title: '评审',
      parentId: 'tag-root',
      position: 'a1',
    });
    const areaTag = makeTag({ id: 'tag-area', title: '公司', position: 'a2' });
    const projectTag = makeTag({ id: 'tag-proj', title: 'Q4', position: 'a3' });

    const area = makeArea({ id: 'area-1', title: '事业', tags: [areaTag] });
    const activeProject = makeProject({
      id: 'proj-1',
      title: '桌面小组件',
      areaId: 'area-1',
      position: 'a1',
      tags: [projectTag],
    });
    const laterProject = makeProject({
      id: 'proj-later',
      title: '明年重构',
      areaId: 'area-1',
      start: Start.SOMEDAY,
      position: 'a0',
    });
    const doneProject = makeProject({
      id: 'proj-done',
      title: '已完成',
      status: ProjectStatus.COMPLETED,
    });

    const taskSecond = makeTask({
      id: 't-2',
      title: '实现原生插件',
      notes: '对齐应用内行样式',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-15T00:00:00.000Z',
      dueDate: '2026-12-18T00:00:00.000Z',
      reminderTime: '09:30',
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
      projectId: 'proj-1',
      position: 'b0',
      tags: [childTag],
    });
    const taskFirst = makeTask({
      id: 't-1',
      title: '稍后项目任务',
      notes: '   ',
      start: Start.ANYTIME,
      projectId: 'proj-later',
      position: 'a0',
      blockedBy: [
        {
          id: 't-2',
          title: '实现原生插件',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-1',
          areaId: null,
        },
      ],
    });
    const taskAreaDirect = makeTask({
      id: 't-3',
      title: '区域直属任务',
      start: Start.ANYTIME,
      areaId: 'area-1',
      position: 'c0',
    });
    const taskCompleted = makeTask({
      id: 't-done',
      title: '已完成任务',
      status: TaskStatus.COMPLETED,
    });
    const taskTrashed = makeTask({
      id: 't-trash',
      title: '废纸篓任务',
      trashedAt: '2026-12-14T00:00:00.000Z',
    });

    const snapshot = buildWidgetSnapshot({
      tasks: [taskSecond, taskCompleted, taskTrashed, taskFirst, taskAreaDirect],
      projects: [activeProject, doneProject, laterProject],
      areas: [area],
      tags: [parentTag, childTag, areaTag, projectTag],
      subtasksByTaskId: new Map([['t-2', { total: 3, done: 1 }]]),
      attachmentTaskIds: new Set(['t-2']),
      taskDependenciesEnabled: true,
      timeZone: 'Asia/Shanghai',
      legacyDateTimeZone: 'Asia/Shanghai',
      theme: 'system',
      language: 'zh',
      labels: LABELS,
      now: NOW,
    });

    expect(snapshot.v).toBe(WIDGET_SNAPSHOT_VERSION);
    expect(snapshot.projects).toEqual([
      { id: 'proj-later', title: '明年重构', areaId: 'area-1', later: true },
      { id: 'proj-1', title: '桌面小组件', areaId: 'area-1', later: false },
    ]);

    expect(snapshot.tasks.map((t) => t.id)).toEqual(['t-1', 't-2', 't-3']);

    const t1 = snapshot.tasks[0]!;
    expect(t1.inLaterProject).toBe(true);
    expect(t1.effectiveAreaId).toBe('area-1');
    expect(t1.areaTitle).toBeNull();
    expect(t1.hasNotes).toBe(false);
    expect(t1.hasRepeat).toBe(false);
    expect(t1.hasAttachments).toBe(false);
    expect(t1.blocked).toBe(true);
    expect(t1.matchedTagIds).toEqual(['tag-area']);

    const t2 = snapshot.tasks[1]!;
    expect(t2).toMatchObject({
      id: 't-2',
      title: '实现原生插件',
      scheduledDate: '2026-12-15',
      dueDate: '2026-12-18',
      reminderTime: '09:30',
      projectId: 'proj-1',
      projectTitle: '桌面小组件',
      areaId: null,
      areaTitle: null,
      effectiveAreaId: 'area-1',
      inLaterProject: false,
      subtasksTotal: 3,
      subtasksDone: 1,
      hasNotes: true,
      hasRepeat: true,
      hasAttachments: true,
      blocked: false,
    });
    expect(new Set(t2.matchedTagIds)).toEqual(
      new Set(['tag-child', 'tag-root', 'tag-proj', 'tag-area']),
    );

    const t3 = snapshot.tasks[2]!;
    expect(t3.areaId).toBe('area-1');
    expect(t3.areaTitle).toBe('事业');
    expect(t3.projectTitle).toBeNull();
  });

  it('按账号时区判定未来计划日期的项目为 Later Project', () => {
    const futureProject = makeProject({
      id: 'proj-future',
      title: '下周开始',
      scheduledDate: '2026-12-16T00:00:00.000Z',
    });
    const todayProject = makeProject({
      id: 'proj-today',
      title: '今天开始',
      scheduledDate: '2026-12-15T00:00:00.000Z',
    });

    const snapshot = buildWidgetSnapshot({
      tasks: [],
      projects: [futureProject, todayProject],
      areas: [],
      tags: [],
      timeZone: 'Asia/Shanghai',
      legacyDateTimeZone: 'Asia/Shanghai',
      theme: 'dark',
      language: 'en',
      labels: LABELS,
      now: NOW,
    });

    const byId = new Map(snapshot.projects.map((p) => [p.id, p]));
    expect(byId.get('proj-future')?.later).toBe(true);
    expect(byId.get('proj-today')?.later).toBe(false);
  });

  it('构建日历小组件数据：weekStartsOn、窗口内已了结计划任务、下次预告与按天展开的外部日程', () => {
    const activeRepeat = makeTask({
      id: 't-repeat',
      title: '每周周会',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-15T00:00:00.000Z',
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
      position: 'a0',
    });
    const completedInWindow = makeTask({
      id: 't-done-1',
      title: '已完成评审',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-10T00:00:00.000Z',
      status: TaskStatus.COMPLETED,
      position: 'a1',
    });
    const cancelledInWindow = makeTask({
      id: 't-cancel-1',
      title: '取消的会议',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-12T00:00:00.000Z',
      status: TaskStatus.CANCELLED,
      position: 'a2',
    });
    const completedTooOld = makeTask({
      id: 't-done-old',
      title: '一年前已完成',
      start: Start.ANYTIME,
      scheduledDate: '2025-12-01T00:00:00.000Z',
      status: TaskStatus.COMPLETED,
      position: 'a3',
    });
    const trashedCompleted = makeTask({
      id: 't-trash-done',
      title: '废纸篓里的已完成',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-15T00:00:00.000Z',
      status: TaskStatus.COMPLETED,
      trashedAt: '2026-12-15T01:00:00.000Z',
      position: 'a4',
    });

    const snapshot = buildWidgetSnapshot({
      tasks: [activeRepeat],
      scheduledTasks: [
        activeRepeat,
        completedInWindow,
        cancelledInWindow,
        completedTooOld,
        trashedCompleted,
      ],
      calendarEvents: [
        {
          id: 'ev-all-day',
          subscriptionId: 'sub-1',
          color: 'green',
          title: '团建',
          start: '2026-12-16',
          end: '2026-12-18',
          allDay: true,
          location: null,
        },
        {
          id: 'ev-timed',
          subscriptionId: 'sub-2',
          color: 'blue',
          title: '产品同步',
          start: '2026-12-15T06:00:00.000Z',
          end: '2026-12-15T07:00:00.000Z',
          allDay: false,
          location: null,
        },
      ],
      projects: [],
      areas: [],
      tags: [],
      timeZone: 'Asia/Shanghai',
      legacyDateTimeZone: 'Asia/Shanghai',
      theme: 'light',
      language: 'zh',
      weekStartsOn: 0,
      labels: LABELS,
      now: NOW,
    });

    expect(snapshot.weekStartsOn).toBe(0);
    expect(snapshot.calendarSettledTasks).toEqual([
      { id: 't-done-1', title: '已完成评审', scheduledDate: '2026-12-10', status: 'COMPLETED' },
      { id: 't-cancel-1', title: '取消的会议', scheduledDate: '2026-12-12', status: 'CANCELLED' },
    ]);
    expect(snapshot.repeatPreviews).toEqual([
      { sourceTaskId: 't-repeat', title: '每周周会', date: '2026-12-22' },
    ]);
    expect(snapshot.calendarEvents).toEqual([
      { id: 'ev-timed', title: '产品同步', date: '2026-12-15', color: 'blue' },
      { id: 'ev-all-day', title: '团建', date: '2026-12-16', color: 'green' },
      { id: 'ev-all-day', title: '团建', date: '2026-12-17', color: 'green' },
    ]);

    const [from, to] = calendarWidgetEventWindow('2026-12-15');
    expect(from).toBe('2026-09-24');
    expect(to).toBe('2027-05-07');
  });

  it('Next Copy 派生实例清除计划日期后，不再为其来源任务输出重复下次预告', () => {
    const activeRepeat = makeTask({
      id: 't-repeat',
      title: '每周周会',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-15T00:00:00.000Z',
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
      position: 'a0',
    });
    const unscheduledNextCopy = makeTask({
      id: 't-repeat-next',
      title: '每周周会',
      start: Start.ANYTIME,
      scheduledDate: null,
      repeatSourceId: 't-repeat',
      position: 'a1',
    });

    const snapshot = buildWidgetSnapshot({
      tasks: [activeRepeat, unscheduledNextCopy],
      scheduledTasks: [activeRepeat],
      repeatLinkedTasks: [unscheduledNextCopy],
      projects: [],
      areas: [],
      tags: [],
      timeZone: 'Asia/Shanghai',
      legacyDateTimeZone: 'Asia/Shanghai',
      theme: 'light',
      language: 'zh',
      labels: LABELS,
      now: NOW,
    });

    expect(snapshot.repeatPreviews).toEqual([]);
  });
});
