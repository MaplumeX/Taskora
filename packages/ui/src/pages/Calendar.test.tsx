import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  useMultiSelectStore,
  useUiInteractionStore,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';
import {
  ProjectStatus,
  Start,
  TaskStatus,
  type FeedItem,
  type ProjectResponseDto,
  type TagResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';

import Calendar from './Calendar';

const WORK_TAG: TagResponseDto = {
  id: 'tag-work',
  title: '工作',
  color: '#3b82f6',
  parentId: null,
  position: 'a0',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

const PERSONAL_TAG: TagResponseDto = {
  id: 'tag-personal',
  title: '个人',
  color: '#10b981',
  parentId: null,
  position: 'a1',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

const BASE_TASKS: TaskResponseDto[] = [
  {
    id: 'task-dec-25',
    title: '圣诞安排',
    notes: null,
    scheduledDate: '2026-12-25T00:00:00.000Z',
    start: Start.ANYTIME,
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
    tags: [PERSONAL_TAG],
    subtasks: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
  {
    id: 'task-dec-25-done',
    title: '已完成采购',
    notes: null,
    scheduledDate: '2026-12-25T00:00:00.000Z',
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.COMPLETED,
    completedAt: '2026-12-25T10:00:00.000Z',
    trashedAt: null,
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [WORK_TAG],
    subtasks: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
];

const BASE_PROJECTS: ProjectResponseDto[] = [
  {
    id: 'proj-dec-20',
    title: '年度总结项目',
    notes: null,
    status: ProjectStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    scheduledDate: '2026-12-20T00:00:00.000Z',
    start: Start.ANYTIME,
    dueDate: null,
    repeatRule: null,
    repeatSourceId: null,
    areaId: null,
    headingId: null,
    position: 'a0',
    hideLaterItems: false,
    hideBlockedItems: false,
    tags: [WORK_TAG],
    taskTotalCount: 4,
    taskCompletedCount: 2,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
];

const BASE_DEADLINES: FeedItem[] = [
  {
    ...BASE_TASKS[0],
    id: 'task-due-only',
    title: '税务申报截止',
    scheduledDate: null,
    dueDate: '2026-12-22T00:00:00.000Z',
    tags: [WORK_TAG],
    type: 'task',
  },
];

const BASE_EVENTS = new Map<string, DayCalendarEvent[]>([
  [
    '2026-12-25',
    [
      {
        event: {
          id: 'ev-1',
          subscriptionId: 'sub-1',
          color: 'blue',
          title: '公司聚餐',
          location: null,
          allDay: true,
          start: '2026-12-25',
          end: '2026-12-25',
        },
        dateKey: '2026-12-25',
        allDay: true,
        startTime: null,
        endTime: null,
        endsAt: 0,
      },
    ],
  ],
]);

const BASE_PREVIEWS: RepeatPreview[] = [
  {
    sourceTaskId: 'rep-1',
    title: '周报预告',
    dateKey: '2026-12-26',
    projectId: null,
    areaId: null,
  },
];

let mockTasks = BASE_TASKS;
let mockProjects = BASE_PROJECTS;
let mockDeadlines = BASE_DEADLINES;
let mockEvents = BASE_EVENTS;
let mockPreviews = BASE_PREVIEWS;
const createTaskMutate = vi.fn();
const createTaskMutateAsync = vi.fn();

let mockIsDesktop = true;

vi.mock('../lib/use-media-query', () => ({
  useIsDesktop: () => mockIsDesktop,
}));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useScheduledTasksQuery: () => ({ data: mockTasks, isLoading: false, isError: false }),
  useProjectsQuery: () => ({ data: mockProjects, isLoading: false, isError: false }),
  useFeedQuery: (view: string) => ({
    data: view === 'deadlines' ? mockDeadlines : [],
    isLoading: false,
    isError: false,
  }),
  useTagsQuery: () => ({ data: [WORK_TAG, PERSONAL_TAG] }),
  useCalendarEvents: () => mockEvents,
  useRepeatPreviews: () => mockPreviews,
  useTaskQuery: () => ({ data: null }),
  useAreasQuery: () => ({ data: [] }),
  useFeatureEnabled: () => false,
  useCreateTask: () => ({
    mutate: createTaskMutate,
    mutateAsync: createTaskMutateAsync,
    isPending: false,
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderCalendar(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route
            path="/calendar"
            element={
              <>
                <Calendar />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockTasks = BASE_TASKS;
  mockProjects = BASE_PROJECTS;
  mockDeadlines = BASE_DEADLINES;
  mockEvents = BASE_EVENTS;
  mockPreviews = BASE_PREVIEWS;
  createTaskMutate.mockReset();
  createTaskMutateAsync.mockReset();
  mockIsDesktop = true;
  useUiInteractionStore.getState().setExpandedId(null);
  useMultiSelectStore.getState().exit();
});

describe('Calendar deep-link query params', () => {
  it('支持 ?date=YYYY-MM-DD 切换月份、打开当天面板并消费查询参数', async () => {
    renderCalendar('/calendar?date=2026-12-25');

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('圣诞安排');
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
  });

  it('支持 ?month=YYYY-MM 切换到目标月份而不自动打开当天面板', async () => {
    renderCalendar('/calendar?month=2027-03');

    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-date="2027-03-15"]')).toBeInTheDocument();
  });

  it('忽略非法的 date 查询参数', () => {
    renderCalendar('/calendar?date=2026-02-31');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Calendar month enhancements', () => {
  it('展示带计划日期的项目与仅有截止日期的任务，并支持隐藏已了结开关', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?month=2026-12');

    expect(document.querySelector('[data-calendar-project-chip="proj-dec-20"]')).toHaveTextContent(
      '年度总结项目',
    );
    expect(document.querySelector('[data-calendar-deadline-chip="task-due-only"]')).toHaveTextContent(
      '税务申报截止',
    );
    expect(document.querySelector('[data-calendar-chip="task-dec-25-done"]')).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /Hide completed|隐藏已了结/ });
    await user.click(toggle);

    expect(
      document.querySelector('[data-calendar-chip="task-dec-25-done"]'),
    ).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-chip="task-dec-25"]')).toBeInTheDocument();
  });

  it('支持 TagFilterBar 按有效 Tag 过滤并在过滤时隐藏日程与下次预告', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?month=2026-12');

    expect(document.querySelector('[data-calendar-event-chip]')).toBeInTheDocument();
    expect(document.querySelector('[data-calendar-preview-chip]')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '工作' }));

    expect(document.querySelector('[data-calendar-project-chip="proj-dec-20"]')).toBeInTheDocument();
    expect(document.querySelector('[data-calendar-deadline-chip="task-due-only"]')).toBeInTheDocument();
    expect(document.querySelector('[data-calendar-chip="task-dec-25"]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-event-chip]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-preview-chip]')).not.toBeInTheDocument();
  });

  it('支持点击年月标题快选跳转，以及键盘左右键与 Home 切月', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?month=2026-12');

    await user.click(screen.getByRole('button', { name: /Choose month and year|选择年月/ }));
    await user.click(screen.getByRole('button', { name: /Next year|下一年/ }));
    const marchLabel = new Intl.DateTimeFormat(document.documentElement.lang || 'en', {
      month: 'short',
    }).format(new Date(2024, 2, 1));
    await user.click(screen.getByRole('button', { name: marchLabel }));

    expect(document.querySelector('[data-calendar-date="2027-03-15"]')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-calendar-date="2027-04-15"]')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-calendar-date="2027-03-15"]')).toBeInTheDocument();
  });

  it('点击任务色块打开当天面板并自动展开该任务，且支持面板内新建任务', async () => {
    const user = userEvent.setup();
    createTaskMutateAsync.mockResolvedValue({
      ...BASE_TASKS[0],
      id: 'task-new-dec-25',
      title: '',
    });
    renderCalendar('/calendar?month=2026-12');

    const chip = document.querySelector<HTMLElement>('[data-calendar-chip="task-dec-25"]')!;
    await user.click(chip);

    const dialog = await screen.findByRole('dialog');
    expect(useUiInteractionStore.getState().expandedId).toBe('task-dec-25');

    // 面板打开时左右方向键不触发底层切月
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-calendar-date="2026-12-25"]')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Add task|添加任务/ }));
    expect(createTaskMutateAsync).toHaveBeenCalledWith({
      title: '',
      start: Start.ANYTIME,
      scheduledDate: '2026-12-25',
    });
    expect(useUiInteractionStore.getState().expandedId).toBe('task-new-dec-25');
  });
});

describe('Calendar mobile split view', () => {
  beforeEach(() => {
    mockIsDesktop = false;
  });

  it('默认打开整月文字总览，点日期格内任意位置（含任务色块）仅原地撕开该周不自动展开编辑，复点收起', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?month=2026-12');

    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'month',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const chip = document.querySelector<HTMLElement>('[data-calendar-chip="task-dec-25"]')!;
    expect(chip).toHaveTextContent('圣诞安排');

    await user.click(chip);

    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'day',
    );
    expect(useUiInteractionStore.getState().expandedId).toBeNull();
    // 顶部留驻的周行仍显示文字色块
    const pinnedWeek = screen.getByTestId('mobile-calendar-pinned-week');
    expect(pinnedWeek.querySelector('[data-calendar-chip="task-dec-25"]')).toBeInTheDocument();
    const panel = screen.getByTestId('mobile-calendar-day-panel');
    expect(panel).toHaveTextContent('公司聚餐');
    expect(panel).toHaveTextContent('圣诞安排');

    // 复点已选中的 25 日格即可合拢回 6×7 整月文字总览
    await user.click(pinnedWeek.querySelector<HTMLElement>('[data-calendar-date="2026-12-25"]')!);
    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'month',
    );
  });

  it('?date= 深链直接原地撕开目标日期所在周并展示当天内容，不弹模态抽屉', async () => {
    renderCalendar('/calendar?date=2026-12-25');

    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'day',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-date="2026-12-25"]')).toHaveAttribute(
      'data-selected',
      'true',
    );
    const panel = screen.getByTestId('mobile-calendar-day-panel');
    expect(panel).toHaveTextContent('公司聚餐');
    expect(panel).toHaveTextContent('圣诞安排');
    expect(panel).toHaveTextContent('已完成采购');
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
  });

  it('留驻周行内点选跨月邻日保持网格原位不跳行，且同步更新顶栏年月与下方列表', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?date=2026-12-25');

    useUiInteractionStore.getState().setExpandedId('task-dec-25');
    useMultiSelectStore.getState().enter('task-dec-25');

    const dec22 = document.querySelector<HTMLElement>('[data-calendar-date="2026-12-22"]')!;
    expect(dec22.querySelector('[data-calendar-deadline-chip="task-due-only"]')).toBeInTheDocument();
    await user.click(dec22);

    expect(useUiInteractionStore.getState().expandedId).toBeNull();
    expect(useMultiSelectStore.getState().active).toBe(false);
    expect(screen.getByTestId('mobile-calendar-day-panel')).toHaveTextContent('税务申报截止');

    // 点底部探出的下一周回到整月，再点击 12 月第 6 行内的 2027-01-01：
    // 保持 12 月 6 行网格 DOM 原位平滑撕开（不瞬移到第 1 行），同时顶栏年月更新为 2027 年 1 月
    await user.click(screen.getByTestId('mobile-calendar-next-week-peek'));
    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'month',
    );
    const jan1 = document.querySelector<HTMLElement>('[data-calendar-date="2027-01-01"]')!;
    await user.click(jan1);
    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'day',
    );
    expect(document.querySelector('[data-calendar-date="2027-01-01"]')).toHaveAttribute(
      'data-selected',
      'true',
    );
    // 同一周内的 2026-12-31 也在留驻行内，且不再灰显，点击可无缝切换不重排网格
    const pinnedWeek = screen.getByTestId('mobile-calendar-pinned-week');
    expect(pinnedWeek.querySelector('[data-calendar-date="2027-01-01"]')).not.toHaveAttribute(
      'data-out-of-month',
    );
    expect(pinnedWeek.querySelector('[data-calendar-date="2026-12-31"]')).toBeInTheDocument();
  });

  it('移动端支持 TagFilterBar、隐藏已了结以及右下角浮动按钮为选中日新建任务', async () => {
    const user = userEvent.setup();
    renderCalendar('/calendar?date=2026-12-25');

    const panel = screen.getByTestId('mobile-calendar-day-panel');
    expect(panel).toHaveTextContent('已完成采购');

    await user.click(screen.getByRole('button', { name: /Hide completed|隐藏已了结/ }));
    expect(panel).not.toHaveTextContent('已完成采购');

    await user.click(screen.getByRole('button', { name: '工作' }));
    expect(panel).not.toHaveTextContent('圣诞安排');
    expect(panel).not.toHaveTextContent('公司聚餐');

    await user.click(screen.getByRole('button', { name: /Add task|添加任务/ }));
    expect(createTaskMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '',
        start: Start.ANYTIME,
        scheduledDate: '2026-12-25',
        tagIds: ['tag-work'],
      }),
      expect.any(Object),
    );
    expect(useUiInteractionStore.getState().expandedId).toBeTruthy();
  });
});
