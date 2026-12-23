import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

import type { TaskResponseDto } from '@taskora/shared';
import { Start, TaskStatus } from '@taskora/shared';
import { useMultiSelectStore, useSelectionStore, useUiInteractionStore } from '@taskora/api';

import { TaskItem } from './TaskItem';
import { MultiSelectToolbar } from './MultiSelectToolbar';
import { SwipeWhenPicker } from './SwipeWhenPicker';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  del: vi.fn(),
  complete: vi.fn(),
  restore: vi.fn(),
  skip: vi.fn(),
  duplicate: vi.fn(async (id: string) => ({ id: `${id}-copy` })),
  task: null as TaskResponseDto | null,
}));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  taskKeys: { detail: (id: string) => ['task', id] },
  useTaskQuery: () => ({ data: mocks.task }),
  useSkipTask: () => ({ mutate: mocks.skip, isPending: false }),
  useCreateNextCopy: () => ({ mutate: vi.fn(), isPending: false }),
  useDuplicateTask: () => ({ mutateAsync: mocks.duplicate }),
  useDuplicateProject: () => ({ mutateAsync: vi.fn() }),
  useUpdateTask: () => ({ mutate: mocks.update, isPending: false }),
  useCompleteTask: () => ({ mutate: mocks.complete, isPending: false }),
  useUncompleteTask: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelTask: () => ({ mutate: vi.fn(), isPending: false }),
  useUncancelTask: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTask: () => ({ mutate: mocks.del, isPending: false }),
  useRestoreTask: () => ({ mutate: mocks.restore, isPending: false }),
  useConvertTaskToProject: () => ({ mutate: vi.fn(), isPending: false }),
  useProjectsQuery: () => ({
    data: [
      { id: 'project-1', title: 'Project Alpha', areaId: null, status: 'ACTIVE', trashedAt: null },
    ],
  }),
  useAreasQuery: () => ({ data: [] }),
  useTagsQuery: () => ({
    data: [
      { id: 'urgent', title: 'Urgent', color: '#EF4444', parentId: null },
      { id: 'home', title: 'Home', color: '#3B82F6', parentId: null },
    ],
  }),
  useCreateTag: () => ({ mutate: vi.fn(), isPending: false }),
}));

const baseTask: TaskResponseDto = {
  id: 'task-1',
  title: 'My task',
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
  subtasks: [],
  createdAt: '2025-07-31T00:00:00.000Z',
  updatedAt: '2025-07-31T00:00:00.000Z',
};

function renderWithProviders(ui: React.ReactElement, path = '/today') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function touch(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', x: number) {
  fireEvent(
    target,
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: 10,
      pointerType: 'touch',
      pointerId: 1,
      button: 0,
    }),
  );
}

function swipeLeft(target: Element) {
  touch(target, 'pointerdown', 300);
  touch(target, 'pointermove', 250);
  touch(target, 'pointermove', 200);
  touch(target, 'pointerup', 200);
  // 左滑后浏览器补发的 click 应被吞掉。
  fireEvent.click(target);
}

function swipeRight(target: Element) {
  touch(target, 'pointerdown', 100);
  touch(target, 'pointermove', 150);
  touch(target, 'pointermove', 200);
  touch(target, 'pointerup', 200);
  fireEvent.click(target);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.task = null;
  useUiInteractionStore.setState({ swipeWhenTaskId: null });
  useMultiSelectStore.setState({ active: false, ids: [] });
  useSelectionStore.setState({ scopes: {}, scopeOrder: [] });
});

describe('TaskItem — 右滑计划', () => {
  it('右滑弹出该任务的计划卡片，不展开、不进入多选', async () => {
    mocks.task = baseTask;
    const onRowClick = vi.fn();
    renderWithProviders(
      <>
        <TaskItem task={baseTask} onToggleComplete={() => {}} onRowClick={onRowClick} />
        <SwipeWhenPicker />
      </>,
    );

    swipeRight(screen.getByText('My task'));

    expect(useUiInteractionStore.getState().swipeWhenTaskId).toBe('task-1');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(onRowClick).not.toHaveBeenCalled();
    expect(useMultiSelectStore.getState().active).toBe(false);

    // 卡片里选「某天」即写入该任务并关闭。
    await userEvent.click(screen.getByRole('button', { name: /someday|某天/i }));
    expect(mocks.update).toHaveBeenCalledWith(
      { id: 'task-1', data: expect.objectContaining({ start: Start.SOMEDAY }) },
      expect.anything(),
    );
    expect(useUiInteractionStore.getState().swipeWhenTaskId).toBeNull();
  });

  it('多选模式中与 Trash 里的行不响应右滑', () => {
    useMultiSelectStore.setState({ active: true, ids: [] });
    const { unmount } = renderWithProviders(
      <TaskItem task={baseTask} onToggleComplete={() => {}} onRowClick={() => {}} />,
    );
    swipeRight(screen.getByText('My task'));
    expect(useUiInteractionStore.getState().swipeWhenTaskId).toBeNull();
    unmount();

    useMultiSelectStore.setState({ active: false, ids: [] });
    renderWithProviders(
      <TaskItem
        task={{ ...baseTask, trashedAt: '2025-08-01T00:00:00.000Z' }}
        onToggleComplete={() => {}}
        onRowClick={() => {}}
      />,
    );
    swipeRight(screen.getByText('My task'));
    expect(useUiInteractionStore.getState().swipeWhenTaskId).toBeNull();
  });
});

describe('TaskItem — 左滑多选', () => {
  it('左滑进入多选模式并勾选本行，不触发行展开', () => {
    const onRowClick = vi.fn();
    renderWithProviders(
      <TaskItem task={baseTask} onToggleComplete={() => {}} onRowClick={onRowClick} />,
    );

    swipeLeft(screen.getByText('My task'));

    expect(useMultiSelectStore.getState()).toMatchObject({ active: true, ids: ['task-1'] });
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('多选模式中点击行（含复选框）只切换勾选', () => {
    const onRowClick = vi.fn();
    const onToggleComplete = vi.fn();
    useMultiSelectStore.setState({ active: true, ids: [] });
    renderWithProviders(
      <TaskItem task={baseTask} onToggleComplete={onToggleComplete} onRowClick={onRowClick} />,
    );

    fireEvent.click(screen.getByText('My task'));
    expect(useMultiSelectStore.getState().ids).toEqual(['task-1']);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(useMultiSelectStore.getState().ids).toEqual([]);

    expect(onRowClick).not.toHaveBeenCalled();
    expect(onToggleComplete).not.toHaveBeenCalled();
  });

  it('Trash 行同样可左滑进入多选', () => {
    renderWithProviders(
      <TaskItem
        task={{ ...baseTask, trashedAt: '2026-09-01T00:00:00.000Z' }}
        onToggleComplete={() => {}}
        onRowClick={() => {}}
      />,
      '/trash',
    );
    swipeLeft(screen.getByText('My task'));
    expect(useMultiSelectStore.getState()).toMatchObject({ active: true, ids: ['task-1'] });
  });

  it('触屏长按派发的 contextmenu 不打开菜单（长按只负责拖动）', () => {
    renderWithProviders(<TaskItem task={baseTask} onToggleComplete={() => {}} />);

    const event = new PointerEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
    });
    fireEvent(screen.getByText('My task'), event);

    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByRole('button', { name: /^(Move|移动)/ })).not.toBeInTheDocument();
  });

  it('触屏连点后派发的无 pointerType 的 contextmenu 也不打开菜单', () => {
    renderWithProviders(<TaskItem task={baseTask} onToggleComplete={() => {}} />);
    const title = screen.getByText('My task');

    // Android WebView 触屏选词派发的 contextmenu 不带 touch 标记，靠最近一次 pointerdown 识别。
    fireEvent(title, new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    fireEvent.contextMenu(title);
    expect(screen.queryByRole('button', { name: /^(Move|移动)/ })).not.toBeInTheDocument();

    // 随后用鼠标右键仍能正常打开。
    fireEvent(title, new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    fireEvent.contextMenu(title);
    expect(screen.getByRole('button', { name: /^(Move|移动)/ })).toBeInTheDocument();
  });
});

describe('TaskItem — 鼠标多选（Ctrl/⌘+点击、⇧+点击）', () => {
  const row = (id: string) => ({ id, kind: 'task' as const });

  function renderRows(onRowClick = vi.fn()) {
    useSelectionStore.getState().registerScope('list', [row('t1'), row('t2'), row('t3')]);
    renderWithProviders(
      <>
        {['t1', 't2', 't3'].map((id) => (
          <TaskItem
            key={id}
            task={{ ...baseTask, id, title: id }}
            onToggleComplete={() => {}}
            onRowClick={onRowClick}
          />
        ))}
      </>,
    );
    return onRowClick;
  }

  beforeEach(() => {
    useSelectionStore.getState().clearSelection();
  });

  it('Ctrl+点击（非 Apple 系）切换单行，不展开', () => {
    const onRowClick = renderRows();
    useSelectionStore.getState().setSelection(['t1']);

    fireEvent.click(screen.getByText('t3'), { ctrlKey: true });
    expect(useSelectionStore.getState().selectedIds).toEqual(['t1', 't3']);
    fireEvent.click(screen.getByText('t1'), { ctrlKey: true });
    expect(useSelectionStore.getState().selectedIds).toEqual(['t3']);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('⇧+点击选中连续范围', () => {
    const onRowClick = renderRows();
    useSelectionStore.getState().setSelection(['t1']);

    fireEvent.click(screen.getByText('t3'), { shiftKey: true });
    expect(useSelectionStore.getState().selectedIds).toEqual(['t1', 't2', 't3']);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('不带修饰键的点击仍走行点击', () => {
    const onRowClick = renderRows();
    fireEvent.click(screen.getByText('t2'));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});

describe('MultiSelectToolbar', () => {
  it('不在多选模式时不渲染', () => {
    renderWithProviders(<MultiSelectToolbar />);
    expect(screen.queryByRole('button', { name: /^(Done|完成)$/ })).not.toBeInTheDocument();
  });

  it('删除作用于全部勾选项并退出模式', async () => {
    const user = userEvent.setup();
    useMultiSelectStore.setState({ active: true, ids: ['a', 'b'] });
    renderWithProviders(<MultiSelectToolbar />);

    expect(screen.getByText(/2/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^(Delete|删除)$/ }));

    expect(mocks.del).toHaveBeenCalledWith('a', expect.anything());
    expect(mocks.del).toHaveBeenCalledWith('b', expect.anything());
    expect(useMultiSelectStore.getState().active).toBe(false);
  });

  it('Trash 页：「删除」换成「放回」，作用于全部勾选项并退出；无转换为项目', async () => {
    const user = userEvent.setup();
    useMultiSelectStore.setState({ active: true, ids: ['a', 'b'] });
    renderWithProviders(<MultiSelectToolbar />, '/trash');

    expect(screen.queryByRole('button', { name: /^(Delete|删除)$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^(Put Back|放回)$/ }));

    expect(mocks.restore).toHaveBeenCalledWith('a', expect.anything());
    expect(mocks.restore).toHaveBeenCalledWith('b', expect.anything());
    expect(mocks.del).not.toHaveBeenCalled();
    expect(useMultiSelectStore.getState().active).toBe(false);
  });

  it('移动：选择项目后批量改写并退出模式', async () => {
    const user = userEvent.setup();
    useMultiSelectStore.setState({ active: true, ids: ['a', 'b'] });
    renderWithProviders(<MultiSelectToolbar />);

    await user.click(screen.getByRole('button', { name: /^(Move|移动)$/ }));
    await user.click(await screen.findByRole('option', { name: /Project Alpha/ }));

    expect(mocks.update).toHaveBeenCalledWith(
      { id: 'a', data: { projectId: 'project-1', areaId: null } },
      expect.anything(),
    );
    expect(mocks.update).toHaveBeenCalledWith(
      { id: 'b', data: { projectId: 'project-1', areaId: null } },
      expect.anything(),
    );
    await waitFor(() => expect(useMultiSelectStore.getState().active).toBe(false));
  });

  it('标签：多选三态，各任务在自己原有的标签上增减', async () => {
    const user = userEvent.setup();
    useSelectionStore.setState({
      scopes: {
        list: [
          { id: 'a', kind: 'task', tagIds: ['urgent', 'home'] },
          { id: 'b', kind: 'task', tagIds: [] },
        ],
      },
      scopeOrder: ['list'],
    });
    useMultiSelectStore.setState({ active: true, ids: ['a', 'b'] });
    renderWithProviders(<MultiSelectToolbar />);

    await user.click(screen.getByRole('button', { name: /^(More|更多)$/ }));
    await user.click(await screen.findByRole('button', { name: /^(Tags|标签)$/ }));

    const urgent = await screen.findByRole('option', { name: 'Urgent' });
    expect(urgent).toHaveAttribute('aria-checked', 'mixed');
    await user.click(urgent);

    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith(
      { id: 'b', data: { tagIds: ['urgent'] } },
      expect.anything(),
    );
  });

  it('「更多」→ 复制：逐个复制全部勾选项并退出模式；Trash 页不提供', async () => {
    const user = userEvent.setup();
    mocks.duplicate.mockClear();
    useMultiSelectStore.setState({ active: true, ids: ['a', 'b'] });
    const { unmount } = renderWithProviders(<MultiSelectToolbar />);

    await user.click(screen.getByRole('button', { name: /^(More|更多)$/ }));
    await user.click(await screen.findByRole('button', { name: /^(Duplicate|复制)$/ }));

    await waitFor(() => expect(mocks.duplicate).toHaveBeenCalledTimes(2));
    expect(mocks.duplicate.mock.calls.map(([id]) => id).sort()).toEqual(['a', 'b']);
    expect(useMultiSelectStore.getState().active).toBe(false);
    unmount();

    useMultiSelectStore.setState({ active: true, ids: ['a'] });
    renderWithProviders(<MultiSelectToolbar />, '/trash');
    await user.click(screen.getByRole('button', { name: /^(More|更多)$/ }));
    await screen.findByRole('button', { name: /^(Tags|标签)$/ });
    expect(screen.queryByRole('button', { name: /^(Duplicate|复制)$/ })).toBeNull();
  });

  it('勾选单个重复任务时「更多」提供跳过本次', async () => {
    const user = userEvent.setup();
    mocks.task = {
      ...baseTask,
      start: Start.ANYTIME,
      scheduledDate: '2026-02-05',
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    };
    useMultiSelectStore.setState({ active: true, ids: ['task-1'] });
    renderWithProviders(<MultiSelectToolbar />);

    await user.click(screen.getByRole('button', { name: /^(More|更多)$/ }));
    await user.click(await screen.findByRole('button', { name: /^(Skip Occurrence|跳过本次)$/ }));

    expect(mocks.skip).toHaveBeenCalledWith('task-1', expect.anything());
    expect(useMultiSelectStore.getState().active).toBe(false);
    mocks.task = null;
  });

  it('勾选单个固定日程重复任务时，计划选择器改期会询问「仅此一次 / 更新规则」', async () => {
    const user = userEvent.setup();
    mocks.task = {
      ...baseTask,
      start: Start.ANYTIME,
      scheduledDate: '2026-02-09',
      repeatRule: { unit: 'week', interval: 1, weekdays: [1], anchor: 'scheduled' },
    };
    useMultiSelectStore.setState({ active: true, ids: ['task-1'] });
    renderWithProviders(<MultiSelectToolbar />);

    await user.click(screen.getByRole('button', { name: /^(When|计划)$/ }));
    await user.click(await screen.findByRole('button', { name: /^(Tomorrow|明天)$/ }));
    expect(
      await screen.findByRole('button', { name: /Update Rule|更新规则/ }),
    ).toBeInTheDocument();
    mocks.task = null;
  });

  it('未勾选任何项时动作禁用；点「完成」退出模式', async () => {
    const user = userEvent.setup();
    useMultiSelectStore.setState({ active: true, ids: [] });
    renderWithProviders(<MultiSelectToolbar />);

    expect(screen.getByRole('button', { name: /^(Delete|删除)$/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /^(Done|完成)$/ }));
    expect(useMultiSelectStore.getState().active).toBe(false);
  });

  it('切换页面即退出多选模式', () => {
    let navigate: ReturnType<typeof useNavigate> = () => {};
    function Nav() {
      navigate = useNavigate();
      return null;
    }
    renderWithProviders(
      <>
        <Nav />
        <MultiSelectToolbar />
      </>,
    );
    act(() => useMultiSelectStore.getState().enter('a'));

    act(() => navigate('/inbox'));
    expect(useMultiSelectStore.getState().active).toBe(false);
  });
});
