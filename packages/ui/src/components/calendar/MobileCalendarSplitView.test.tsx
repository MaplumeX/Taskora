import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  groupCalendarDayBuckets,
  useMobileLayoutStore,
  useMultiSelectStore,
  useUiInteractionStore,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';
import { Start, TaskStatus, type FeedItem, type TaskResponseDto } from '@taskora/shared';

import { MobileCalendarSplitView } from './MobileCalendarSplitView';

const createTaskMutate = vi.fn();

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useCreateTask: () => ({ mutate: createTaskMutate, isPending: false }),
  useTaskQuery: () => ({ data: null }),
  useAreasQuery: () => ({ data: [] }),
  useProjectsQuery: () => ({ data: [] }),
  useTagsQuery: () => ({ data: [] }),
  useFeatureEnabled: () => false,
}));

function makeTask(
  id: string,
  scheduledDate: string,
  overrides: Partial<TaskResponseDto> = {},
): TaskResponseDto {
  return {
    id,
    title: id,
    notes: null,
    scheduledDate,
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
    tags: [],
    subtasks: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEvent(
  id: string,
  dateKey: string,
  color: DayCalendarEvent['event']['color'],
): DayCalendarEvent {
  return {
    event: {
      id,
      subscriptionId: `sub-${color}`,
      color,
      title: id,
      location: null,
      allDay: true,
      start: dateKey,
      end: dateKey,
    },
    dateKey,
    allDay: true,
    startTime: null,
    endTime: null,
    endsAt: 0,
  };
}

function renderSplitView(
  overrides: Partial<React.ComponentProps<typeof MobileCalendarSplitView>> = {},
) {
  const anchor = new Date(2026, 11, 1);
  const dec16 = new Date(2026, 11, 16, 12).toISOString();
  const dec17 = new Date(2026, 11, 17, 12).toISOString();
  const dec22 = new Date(2026, 11, 22, 12).toISOString();

  const tasks = [
    makeTask('active-dec16', dec16, { title: '整理产品评审' }),
    makeTask('done-dec17', dec17, { title: '昨日采购', status: TaskStatus.COMPLETED }),
    makeTask('next-week-dec22', dec22, { title: '下周发布检查' }),
  ];
  const deadlines: FeedItem[] = [
    {
      ...makeTask('due-dec16', dec16, { title: '季度预算截止' }),
      tags: [],
      scheduledDate: null,
      dueDate: dec16,
      type: 'task',
    },
  ];
  const bucketsByDate = groupCalendarDayBuckets({ tasks, deadlineItems: deadlines });
  const eventsByDate = new Map<string, DayCalendarEvent[]>([
    ['2026-12-16', [makeEvent('ev-green', '2026-12-16', 'green')]],
  ]);
  const previewsByDate = new Map<string, RepeatPreview[]>([
    [
      '2026-12-18',
      [{ sourceTaskId: 'rep-1', title: '周报', dateKey: '2026-12-18', projectId: null, areaId: null }],
    ],
  ]);

  const props: React.ComponentProps<typeof MobileCalendarSplitView> = {
    anchor,
    expandedDay: null,
    periodLabel: '2026年12月',
    locale: 'zh-CN',
    weekStartsOn: 1,
    bucketsByDate,
    previewsByDate,
    eventsByDate,
    depsEnabled: false,
    isLoading: false,
    isError: false,
    hideSettled: false,
    monthPickerOpen: false,
    tagFilterBar: null,
    onMonthPickerOpenChange: vi.fn(),
    onToggleHideSettled: vi.fn(),
    onOpenDay: vi.fn(),
    onCollapseToMonth: vi.fn(),
    onSelectMonth: vi.fn(),
    onStepMonth: vi.fn(),
    onStepWeek: vi.fn(),
    onJumpToday: vi.fn(),
    ...overrides,
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    props,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/calendar']}>
          <MobileCalendarSplitView {...props} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  createTaskMutate.mockReset();
  useUiInteractionStore.getState().setExpandedId(null);
  useMultiSelectStore.getState().exit();
  useMobileLayoutStore.getState().setMode('hub');
});

describe('MobileCalendarSplitView (TickTick in-place row accordion)', () => {
  it('默认整月文字态展示 42 格与每日简略文字色块，点色块仅打开该日不直接编辑，支持左右滑切月', async () => {
    const user = userEvent.setup();
    const onOpenDay = vi.fn();
    const onStepMonth = vi.fn();
    renderSplitView({ expandedDay: null, onOpenDay, onStepMonth });

    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'month',
    );
    expect(document.querySelectorAll('[data-calendar-date]')).toHaveLength(42);
    const chip = document.querySelector<HTMLElement>('[data-calendar-chip="active-dec16"]')!;
    expect(chip).toHaveTextContent('整理产品评审');
    expect(chip.tagName).toBe('SPAN');
    expect(document.querySelector('[data-calendar-deadline-chip="due-dec16"]')).toHaveTextContent(
      '季度预算截止',
    );

    await user.click(chip);
    expect(onOpenDay).toHaveBeenCalledWith(expect.any(Date));

    const overview = screen.getByTestId('mobile-calendar-month-overview');
    fireEvent.touchStart(overview, { touches: [{ clientX: 220, clientY: 200 }] });
    fireEvent.touchEnd(overview, { changedTouches: [{ clientX: 120, clientY: 205 }] });
    expect(onStepMonth).toHaveBeenCalledWith(1);

    fireEvent.touchStart(overview, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchEnd(overview, { changedTouches: [{ clientX: 210, clientY: 203 }] });
    expect(onStepMonth).toHaveBeenCalledWith(-1);
  });

  it('原地撕开态保留顶部该周文字色块、中间展开列表、底部探出下一周，支持复点收起与手势切周', async () => {
    const user = userEvent.setup();
    const onOpenDay = vi.fn();
    const onStepWeek = vi.fn();
    const onCollapseToMonth = vi.fn();
    renderSplitView({
      expandedDay: new Date(2026, 11, 16),
      onOpenDay,
      onStepWeek,
      onCollapseToMonth,
    });

    expect(screen.getByTestId('mobile-calendar-split-view')).toHaveAttribute(
      'data-calendar-mode',
      'day',
    );

    const pinnedWeek = screen.getByTestId('mobile-calendar-pinned-week');
    expect(pinnedWeek.querySelectorAll('[data-calendar-date]')).toHaveLength(7);
    expect(pinnedWeek.querySelector('[data-calendar-date="2026-12-16"]')).toHaveAttribute(
      'data-selected',
      'true',
    );
    // 顶部留驻的这一周依然保留文字色块
    expect(pinnedWeek.querySelector('[data-calendar-chip="active-dec16"]')).toHaveTextContent(
      '整理产品评审',
    );

    // 底部探出下一周仅保留干净日期数字（隐藏半截色块），且 gridTemplateRows 使用恒定 6fr 轨道
    const peek = screen.getByTestId('mobile-calendar-next-week-peek');
    expect(peek.parentElement).toHaveTextContent('22');
    expect(peek.parentElement).not.toHaveTextContent('下周发布检查');
    expect(screen.getByTestId('mobile-calendar-month-overview').style.gridTemplateRows).toContain(
      '0.95fr 4.6fr 0.45fr',
    );

    // 点击同周另一天直接切换，再次点击已选中当天（含色块区域）统一收起回整月
    await user.click(pinnedWeek.querySelector<HTMLElement>('[data-calendar-date="2026-12-17"]')!);
    expect(onOpenDay).toHaveBeenCalledWith(expect.any(Date));

    await user.click(pinnedWeek.querySelector<HTMLElement>('[data-calendar-chip="active-dec16"]')!);
    expect(onCollapseToMonth).toHaveBeenCalledTimes(1);

    // 顶部周行左滑切下一周、下拉回整月
    fireEvent.touchStart(pinnedWeek, { touches: [{ clientX: 200, clientY: 80 }] });
    fireEvent.touchEnd(pinnedWeek, { changedTouches: [{ clientX: 110, clientY: 84 }] });
    expect(onStepWeek).toHaveBeenCalledWith(1);

    fireEvent.touchStart(pinnedWeek, { touches: [{ clientX: 150, clientY: 60 }] });
    fireEvent.touchEnd(pinnedWeek, { changedTouches: [{ clientX: 152, clientY: 120 }] });
    expect(onCollapseToMonth).toHaveBeenCalledTimes(2);

    // 点击底部探出的下一周同样收起回整月
    await user.click(peek);
    expect(onCollapseToMonth).toHaveBeenCalledTimes(3);
  });

  it('编辑展开任务或多选态时，底部探出周与浮动新建按钮自动让位，且 FAB 避让 tabs 底栏', async () => {
    const user = userEvent.setup();
    const onOpenDay = vi.fn();
    useMobileLayoutStore.getState().setMode('tabs');
    renderSplitView({ expandedDay: new Date(2026, 11, 16), onOpenDay });

    const addButton = screen.getByRole('button', { name: /Add task|添加任务/ });
    expect(addButton.parentElement?.className).toContain('4.75rem');
    expect(screen.getByTestId('mobile-calendar-next-week-peek')).toBeInTheDocument();

    await user.click(addButton);
    expect(onOpenDay).toHaveBeenCalledWith(expect.any(Date), expect.any(String));
    expect(createTaskMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '',
        start: Start.ANYTIME,
        scheduledDate: '2026-12-16',
      }),
      expect.any(Object),
    );

    act(() => {
      useUiInteractionStore.getState().setExpandedId('active-dec16');
    });
    expect(addButton.parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('mobile-calendar-next-week-peek')).not.toBeInTheDocument();

    act(() => {
      useUiInteractionStore.getState().setExpandedId(null);
      useMultiSelectStore.getState().enter('active-dec16');
    });
    expect(screen.queryByRole('button', { name: /Add task|添加任务/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-calendar-next-week-peek')).not.toBeInTheDocument();
  });
});
