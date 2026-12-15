import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

let latestReactFlowProps: Record<string, unknown> = {};

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      latestReactFlowProps = props;
      return React.createElement(actual.ReactFlow as React.ComponentType<Record<string, unknown>>, props);
    },
  };
});

const mutateUpdateTask = vi.fn();
const mutateUpdateGraphPositions = vi.fn();
const mutateCreateTask = vi.fn();
const mutateCreateSuccessor = vi.fn();
const mutateCompleteTask = vi.fn();
const revealTaskMock = vi.fn();

let mockExpandedId: string | null = null;
let mockRevealId: string | null = null;

vi.mock('@taskora/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taskora/api')>();
  return {
    ...actual,
    useProjectsQuery: () => ({
      data: [
        { id: 'proj-1', title: 'Main Project' },
        { id: 'proj-ext', title: 'External Project' },
      ],
    }),
    useTasksQuery: () => ({ data: [] }),
    useTaskQuery: () => ({ data: undefined }),
    useUpdateTask: () => ({ mutate: mutateUpdateTask, isPending: false }),
    useUpdateTaskGraphPositions: () => ({ mutate: mutateUpdateGraphPositions, isPending: false }),
    useCreateTask: () => ({ mutate: mutateCreateTask, isPending: false }),
    useCreateSuccessorTask: () => ({ mutate: mutateCreateSuccessor, isPending: false }),
    useCompleteTask: () => ({ mutate: mutateCompleteTask }),
    useUncompleteTask: () => ({ mutate: vi.fn() }),
    useUncancelTask: () => ({ mutate: vi.fn() }),
    useRevealTask: () => revealTaskMock,
    useFeatureEnabled: () => true,
    useCalendarDay: () => '2026-12-14',
    useAddAttachmentFiles: () => vi.fn(),
    useUiInteractionStore: Object.assign(
      (selector: (s: Record<string, unknown>) => unknown) =>
        selector({
          expandedId: mockExpandedId,
          revealId: mockRevealId,
          subtaskDraftTaskId: null,
          setExpandedId: (id: string | null) => {
            mockExpandedId = id;
          },
          setRevealId: (id: string | null) => {
            mockRevealId = id;
          },
          takeSubtaskDraft: () => false,
        }),
      {
        getState: () => ({
          expandedId: mockExpandedId,
          revealId: mockRevealId,
          setExpandedId: (id: string | null) => {
            mockExpandedId = id;
          },
          setRevealId: (id: string | null) => {
            mockRevealId = id;
          },
          takeSubtaskDraft: () => false,
        }),
      },
    ),
  };
});

vi.mock('@/components/task/TaskRowExpanded', () => ({
  TaskRowExpanded: ({ current }: { current: TaskResponseDto }) => (
    <div data-testid="mock-task-row-expanded">Expanded editor for {current.title}</div>
  ),
}));

import { ProjectGraphLayout } from './ProjectGraphLayout';

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function makeTask(overrides: Partial<TaskResponseDto> & { id: string; title: string }): TaskResponseDto {
  return {
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    position: 'a0',
    projectId: 'proj-1',
    headingId: null,
    areaId: null,
    blockedByIds: [],
    blockedBy: [],
    blocks: [],
    graphPosition: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function renderGraph(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProjectGraphLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestReactFlowProps = {};
    window.localStorage.clear();
    mockExpandedId = null;
    mockRevealId = null;
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    if (typeof globalThis.DOMMatrixReadOnly === 'undefined') {
      globalThis.DOMMatrixReadOnly = class {
        m22 = 1;
        m41 = 0;
        m42 = 0;
      } as unknown as typeof DOMMatrixReadOnly;
    }
  });

  it('renders empty state with add-task action using empty title consistent with list/board views', () => {
    renderGraph(<ProjectGraphLayout projectId="proj-1" tasks={[]} headings={[]} />);
    expect(screen.getByTestId('project-graph-empty')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /New task|新建任务/i })[0]);
    expect(mutateCreateTask).toHaveBeenCalledTimes(1);
    expect(mutateCreateTask.mock.calls[0][0]).toMatchObject({
      title: '',
      projectId: 'proj-1',
    });
  });

  it('triggers single-step batch auto-layout and opens floating editor without altering node layout', () => {
    const t1 = makeTask({ id: 't1', title: 'Draft Spec', position: 'a0', graphPosition: { x: 10, y: 20 } });
    const t2 = makeTask({
      id: 't2',
      title: 'Implement Canvas',
      position: 'a1',
      blockedByIds: ['t1'],
      blockedBy: [
        {
          id: 't1',
          title: 'Draft Spec',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: 'proj-1',
          areaId: null,
        },
      ],
      graphPosition: { x: 360, y: 20 },
    });

    const { rerender } = renderGraph(
      <ProjectGraphLayout projectId="proj-1" tasks={[t1, t2]} headings={[]} />,
    );

    const autoBtn = screen.getByRole('button', { name: /Auto layout|自动整理/i });
    fireEvent.click(autoBtn);
    expect(mutateUpdateGraphPositions).toHaveBeenCalledTimes(1);
    const patches = mutateUpdateGraphPositions.mock.calls[0][0] as Array<{
      id: string;
      graphPosition: { x: number; y: number };
    }>;
    expect(patches.map((p) => p.id)).toEqual(['t1', 't2']);

    // Simulate expanded task opening the in-place TaskItem expanded card overlay
    mockExpandedId = 't1';
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ProjectGraphLayout projectId="proj-1" tasks={[t1, t2]} headings={[]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('rf__node-t1')).toHaveStyle({ zIndex: '1000' });
    expect(screen.getByTestId('graph-expanded-card')).toBeInTheDocument();
    expect(screen.getByTestId('mock-task-row-expanded')).toHaveTextContent('Draft Spec');
  });

  it('creates a task only when double-clicking blank pane, not edges or nodes', () => {
    const t1 = makeTask({ id: 't1', title: 'A', position: 'a0', graphPosition: { x: 0, y: 0 } });
    const t2 = makeTask({
      id: 't2',
      title: 'B',
      position: 'a1',
      blockedByIds: ['t1'],
      graphPosition: { x: 372, y: 0 },
    });

    const { container } = renderGraph(
      <ProjectGraphLayout projectId="proj-1" tasks={[t1, t2]} headings={[]} />,
    );

    // Double-clicking a descendant inside the pane (e.g. node or edge area) must NOT create a task
    const nodeEl = container.querySelector('[data-graph-node="t1"]')!;
    fireEvent.doubleClick(nodeEl);
    expect(mutateCreateTask).not.toHaveBeenCalled();

    const edgesLayer = container.querySelector('.react-flow__edges')!;
    fireEvent.doubleClick(edgesLayer);
    expect(mutateCreateTask).not.toHaveBeenCalled();

    // Double-clicking the blank pane itself creates a task with empty title
    const pane = container.querySelector('.react-flow__pane')!;
    fireEvent.doubleClick(pane);
    expect(mutateCreateTask).toHaveBeenCalledTimes(1);
    expect(mutateCreateTask.mock.calls[0][0]).toMatchObject({ title: '', projectId: 'proj-1' });
  });

  it('remembers per-project LR/TB layout direction across remounts', () => {
    const t1 = makeTask({ id: 't1', title: 'A', position: 'a0', graphPosition: { x: 0, y: 0 } });
    const t2 = makeTask({
      id: 't2',
      title: 'B',
      position: 'a1',
      blockedByIds: ['t1'],
      graphPosition: { x: 372, y: 0 },
    });

    const { unmount } = renderGraph(
      <ProjectGraphLayout projectId="proj-remember" tasks={[t1, t2]} headings={[]} />,
    );
    const tbBtn = screen.getByRole('button', { name: /Top to bottom|从上到下/i });
    expect(tbBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(tbBtn);
    expect(tbBtn).toHaveAttribute('aria-pressed', 'true');

    unmount();

    renderGraph(
      <ProjectGraphLayout projectId="proj-remember" tasks={[t1, t2]} headings={[]} />,
    );
    expect(
      screen.getByRole('button', { name: /Top to bottom|从上到下/i }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps unpositioned nodes pinned across task/edge changes without writing on read-only view', () => {
    const t1 = makeTask({ id: 't1', title: 'Alpha', position: 'a0', graphPosition: null });
    const t2 = makeTask({ id: 't2', title: 'Beta', position: 'a1', graphPosition: null });
    const t3 = makeTask({ id: 't3', title: 'Gamma', position: 'a2', graphPosition: null });

    const { rerender } = renderGraph(
      <ProjectGraphLayout projectId="proj-pin" tasks={[t1, t2, t3]} headings={[]} />,
    );

    // Pure viewing must not trigger any coordinate writes
    expect(mutateUpdateGraphPositions).not.toHaveBeenCalled();
    expect(mutateUpdateTask).not.toHaveBeenCalled();

    const initialNodes = latestReactFlowProps.nodes as Array<{
      id: string;
      position: { x: number; y: number };
    }>;
    const posById = new Map(initialNodes.map((n) => [n.id, n.position]));

    // Simulate external/expanded-card edge addition and removing t3 (e.g. completed):
    // remaining unpositioned tasks t1 and t2 must stay pinned at their exact positions
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ProjectGraphLayout
            projectId="proj-pin"
            tasks={[t1, { ...t2, blockedByIds: ['t1'] }]}
            headings={[]}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const updatedNodes = latestReactFlowProps.nodes as Array<{
      id: string;
      position: { x: number; y: number };
    }>;
    expect(updatedNodes.find((n) => n.id === 't1')?.position).toEqual(posById.get('t1'));
    expect(updatedNodes.find((n) => n.id === 't2')?.position).toEqual(posById.get('t2'));
  });

  it('freezes all unpositioned nodes when connecting or unlinking an edge', () => {
    const t1 = makeTask({ id: 't1', title: 'A', position: 'a0', graphPosition: null });
    const t2 = makeTask({ id: 't2', title: 'B', position: 'a1', graphPosition: null });
    const t3 = makeTask({ id: 't3', title: 'C', position: 'a2', graphPosition: null });

    renderGraph(<ProjectGraphLayout projectId="proj-wire" tasks={[t1, t2, t3]} headings={[]} />);
    const initialNodes = latestReactFlowProps.nodes as Array<{
      id: string;
      position: { x: number; y: number };
    }>;
    const posById = new Map(initialNodes.map((n) => [n.id, n.position]));

    const onConnect = latestReactFlowProps.onConnect as (conn: {
      source: string;
      target: string;
    }) => void;
    act(() => {
      onConnect({ source: 't1', target: 't2' });
    });

    // Target task gets both blockedByIds and its current graphPosition in one update
    expect(mutateUpdateTask).toHaveBeenCalledTimes(1);
    expect(mutateUpdateTask.mock.calls[0][0]).toEqual({
      id: 't2',
      data: { blockedByIds: ['t1'], graphPosition: posById.get('t2') },
    });
    // Remaining unpositioned tasks (t1, t3) are batch-frozen at their on-screen coordinates
    expect(mutateUpdateGraphPositions).toHaveBeenCalledTimes(1);
    expect(mutateUpdateGraphPositions.mock.calls[0][0]).toEqual([
      { id: 't1', graphPosition: posById.get('t1') },
      { id: 't3', graphPosition: posById.get('t3') },
    ]);
  });

  it('freezes remaining unpositioned nodes in one batch when dragging a node or creating a task', () => {
    const t1 = makeTask({ id: 't1', title: 'A', position: 'a0', graphPosition: null });
    const t2 = makeTask({ id: 't2', title: 'B', position: 'a1', graphPosition: null });

    const { container } = renderGraph(
      <ProjectGraphLayout projectId="proj-drag" tasks={[t1, t2]} headings={[]} />,
    );
    const initialNodes = latestReactFlowProps.nodes as Array<{
      id: string;
      position: { x: number; y: number };
    }>;
    const posById = new Map(initialNodes.map((n) => [n.id, n.position]));

    // Dragging t1 commits t1's new position AND freezes t2 in a single batch call
    const onNodeDragStop = latestReactFlowProps.onNodeDragStop as (
      event: unknown,
      node: { id: string; position: { x: number; y: number } },
    ) => void;
    act(() => {
      onNodeDragStop({}, { id: 't1', position: { x: 420, y: 180 } });
    });

    expect(mutateUpdateTask).not.toHaveBeenCalled();
    expect(mutateUpdateGraphPositions).toHaveBeenCalledTimes(1);
    expect(mutateUpdateGraphPositions.mock.calls[0][0]).toEqual([
      { id: 't1', graphPosition: { x: 420, y: 180 } },
      { id: 't2', graphPosition: posById.get('t2') },
    ]);

    // Double-clicking blank pane while unpositioned tasks exist also freezes them
    mutateUpdateGraphPositions.mockClear();
    const pane = container.querySelector('.react-flow__pane')!;
    fireEvent.doubleClick(pane);
    expect(mutateCreateTask).toHaveBeenCalledTimes(1);
    expect(mutateUpdateGraphPositions).toHaveBeenCalledTimes(1);
    expect(mutateUpdateGraphPositions.mock.calls[0][0]).toEqual([
      { id: 't1', graphPosition: { x: 420, y: 180 } },
      { id: 't2', graphPosition: posById.get('t2') },
    ]);
  });

  it('freezes unpositioned nodes when unlinking an existing edge', () => {
    const t1 = makeTask({ id: 't1', title: 'A', position: 'a0', graphPosition: null });
    const t2 = makeTask({
      id: 't2',
      title: 'B',
      position: 'a1',
      blockedByIds: ['t1'],
      graphPosition: null,
    });

    renderGraph(<ProjectGraphLayout projectId="proj-unlink" tasks={[t1, t2]} headings={[]} />);
    const initialNodes = latestReactFlowProps.nodes as Array<{
      id: string;
      position: { x: number; y: number };
    }>;
    const posById = new Map(initialNodes.map((n) => [n.id, n.position]));
    const edges = latestReactFlowProps.edges as Array<{
      data: { onUnlink: (sourceId: string, targetId: string) => void };
    }>;

    act(() => {
      edges[0].data.onUnlink('t1', 't2');
    });

    expect(mutateUpdateTask).toHaveBeenCalledTimes(1);
    expect(mutateUpdateTask.mock.calls[0][0]).toEqual({
      id: 't2',
      data: { blockedByIds: [], graphPosition: posById.get('t2') },
    });
    expect(mutateUpdateGraphPositions).toHaveBeenCalledTimes(1);
    expect(mutateUpdateGraphPositions.mock.calls[0][0]).toEqual([
      { id: 't1', graphPosition: posById.get('t1') },
    ]);
  });
});
