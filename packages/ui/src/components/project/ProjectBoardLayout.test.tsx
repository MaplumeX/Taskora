import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HeadingStatus,
  ProjectStatus,
  ProjectViewMode,
  Start,
  TaskStatus,
  type ProjectHeadingResponseDto,
  type ProjectResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';

import { usePreferencesStore, useSelectionStore, useUiInteractionStore } from '@taskora/api';
import { AppDndProvider } from '../../lib/appDnd';
import { ProjectBoardLayout } from './ProjectBoardLayout';
import ProjectDetail from '@/pages/ProjectDetail';
import { KeyboardShortcuts } from '@/components/keyboard/KeyboardShortcuts';
import {
  UNGROUPED,
  navigateBoardGrid,
  normalizeLayout,
  placeTask,
  resolveBoardTaskCollision,
  resolveTaskPlacement,
  visibleBoardColumns,
  type BoardRect,
  type ContainerId,
  type LayoutState,
} from './projectLayout';

const mockCreateTask = vi.fn();
const mockCreateHeading = vi.fn();
const mockUpdateProject = vi.fn();
const mockReorderLayout = vi.fn();
let mockProjects: ProjectResponseDto[] = [];
let mockTasks: TaskResponseDto[] = [];
let mockHeadings: ProjectHeadingResponseDto[] = [];

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectsQuery: () => ({ data: mockProjects, isLoading: false, isError: false }),
  useProjectQuery: () => ({ data: mockProjects[0], isLoading: false, isError: false }),
  useTasksQuery: (query?: { completed?: boolean }) => ({
    data: query?.completed ? [] : mockTasks,
    isLoading: false,
    isError: false,
  }),
  useProjectHeadingsQuery: () => ({ data: mockHeadings, isLoading: false, isError: false }),
  useCreateTask: () => ({ mutate: mockCreateTask, isPending: false }),
  useCreateProjectHeading: () => ({ mutate: mockCreateHeading, isPending: false }),
  useUpdateProject: () => ({ mutate: mockUpdateProject, isPending: false }),
  useReorderProjectHeadingLayout: () => ({ mutate: mockReorderLayout, isPending: false }),
}));

function makeTask(id: string, title: string, overrides: Partial<TaskResponseDto> = {}): TaskResponseDto {
  return {
    id,
    title,
    notes: null,
    scheduledDate: null,
    dueDate: null,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    occurrenceDate: null,
    start: Start.ANYTIME,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    position: 'a0',
    projectId: 'p1',
    headingId: null,
    areaId: null,
    tags: [],
    subtasks: [],
    attachments: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeHeading(id: string, title: string): ProjectHeadingResponseDto {
  return {
    id,
    title,
    position: 'a0',
    projectId: 'p1',
    status: HeadingStatus.ACTIVE,
    completedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeProject(overrides: Partial<ProjectResponseDto> = {}): ProjectResponseDto {
  return {
    id: 'p1',
    title: 'Launch v2',
    notes: null,
    areaId: null,
    position: 'a0',
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    scheduledDate: null,
    dueDate: null,
    hideLaterItems: false,
    viewMode: ProjectViewMode.BOARD,
    completedAt: null,
    trashedAt: null,
    tags: [],
    taskTotalCount: 2,
    taskCompletedCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AppDndProvider>
        <MemoryRouter initialEntries={['/projects/p1']}>
          <Routes>
            <Route path="/projects/:id" element={ui} />
          </Routes>
        </MemoryRouter>
      </AppDndProvider>
    </QueryClientProvider>,
  );
}

describe('projectLayout — board helpers', () => {
  it('always keeps ungrouped column visible in normal mode and hides it only when filtering has no ungrouped matches', () => {
    const h1 = makeHeading('h1', 'Design');
    const h2 = makeHeading('h2', 'Build');
    expect(visibleBoardColumns(normalizeLayout([], []), false)).toEqual([UNGROUPED]);
    expect(
      visibleBoardColumns(normalizeLayout([makeTask('t1', 'A', { headingId: 'h1' })], [h1, h2]), false),
    ).toEqual([UNGROUPED, 'h1', 'h2']);
    expect(
      visibleBoardColumns(normalizeLayout([makeTask('t1', 'A', { headingId: 'h1' })], [h1, h2]), true),
    ).toEqual(['h1', 'h2']);
    expect(
      visibleBoardColumns(
        normalizeLayout(
          [makeTask('t0', 'Loose'), makeTask('t1', 'A', { headingId: 'h1' })],
          [h1, h2],
        ),
        true,
      ),
    ).toEqual([UNGROUPED, 'h1', 'h2']);
  });

  it('navigates 2D board grid across columns and within columns', () => {
    const h1 = makeHeading('h1', 'Design');
    const h2 = makeHeading('h2', 'Build');
    const layout = normalizeLayout(
      [
        makeTask('t1', 'A', { headingId: 'h1' }),
        makeTask('t2', 'B', { headingId: 'h1' }),
        makeTask('t3', 'C', { headingId: 'h2' }),
      ],
      [h1, h2],
    );
    const cols = visibleBoardColumns(layout, false);
    expect(navigateBoardGrid(cols, layout, 'h1', 'down')).toBe('t1');
    expect(navigateBoardGrid(cols, layout, 't1', 'down')).toBe('t2');
    expect(navigateBoardGrid(cols, layout, 't2', 'right')).toBe('t3'); // clamps to last row of col 2
    expect(navigateBoardGrid(cols, layout, 't3', 'left')).toBe('t1');
    expect(navigateBoardGrid(cols, layout, 'h1', 'left')).toBe('h1'); // boundary clamp
  });

  it('converges without oscillating between source and empty/non-empty columns across all pointer coordinates', () => {
    const h1 = makeHeading('h1', 'Design');
    const h2 = makeHeading('h2', 'Build');
    const cardHeights: Record<string, number> = {
      t1: 96, // tall card in source column
      t2: 44, // short card in column 3
      t3: 80,
    };
    const colSpecs: Array<{ id: ContainerId; left: number; width: number }> = [
      { id: UNGROUPED, left: 24, width: 280 },
      { id: 'h1', left: 320, width: 280 }, // empty middle column (16px gap on both sides)
      { id: 'h2', left: 616, width: 280 },
    ];
    const TOP_Y = 140;
    const GAP_Y = 8;

    const measureBoard = (layout: LayoutState) => {
      const containerRects = new Map<ContainerId, BoardRect>();
      const taskRects = new Map<string, BoardRect>();
      for (const col of colSpecs) {
        const ids = layout.containers[col.id] ?? [];
        let cursorY = TOP_Y;
        for (const id of ids) {
          const height = cardHeights[id] ?? 56;
          taskRects.set(id, {
            top: cursorY,
            bottom: cursorY + height,
            left: col.left,
            right: col.left + col.width,
            width: col.width,
            height,
          });
          cursorY += height + GAP_Y;
        }
        // Empty column container collapses to compact 4px height on desktop.
        const containerHeight = ids.length > 0 ? cursorY - GAP_Y - TOP_Y : 4;
        containerRects.set(col.id, {
          top: TOP_Y,
          bottom: TOP_Y + containerHeight,
          left: col.left,
          right: col.left + col.width,
          width: col.width,
          height: containerHeight,
        });
      }
      return { containerRects, taskRects };
    };

    const initialLayout = normalizeLayout(
      [
        makeTask('t1', 'Dragged tall card'),
        makeTask('t2', 'Short card', { headingId: 'h2' }),
        makeTask('t3', 'Medium card', { headingId: 'h2' }),
      ],
      [h1, h2],
    );

    // Simulate dnd-kit MeasuringStrategy.Always feedback loop across a dense (x, y) grid:
    // including column headers, empty slots, 16px inter-column gaps, card midpoints, and below columns.
    for (let x = 20; x <= 920; x += 12) {
      for (let y = 90; y <= 360; y += 10) {
        let current = initialLayout;
        let moves = 0;
        for (let step = 0; step < 6; step++) {
          const { containerRects, taskRects } = measureBoard(current);
          const hit = resolveBoardTaskCollision(current, 't1', { x, y }, containerRects, taskRects);
          expect(hit).not.toBeNull();
          if (!hit || hit.overKey === 'task:t1') break;
          const placement = resolveTaskPlacement(current, hit.overKey, hit.edge);
          if (!placement) break;
          const next = placeTask(current, 't1', placement);
          if (!next) break;
          current = next;
          moves += 1;
        }
        // Must converge to a fixed point immediately (never oscillate between columns or slots).
        expect(moves).toBeLessThanOrEqual(1);
      }
    }

    // Verify specific semantic placements:
    const { containerRects, taskRects } = measureBoard(initialLayout);
    // Right half of the 16px gap between ungrouped (24..304) and empty h1 (320..600) targets h1.
    expect(
      resolveBoardTaskCollision(initialLayout, 't1', { x: 314, y: 120 }, containerRects, taskRects),
    ).toEqual({ overKey: 'container:h1', edge: 'after' });
    // Above first card in h2 (column header) targets before first card.
    expect(
      resolveBoardTaskCollision(initialLayout, 't1', { x: 700, y: 100 }, containerRects, taskRects),
    ).toEqual({ overKey: 'task:t2', edge: 'before' });
    // Below last card in h2 (Add Task button / empty canvas) appends to tail of h2.
    expect(
      resolveBoardTaskCollision(initialLayout, 't1', { x: 700, y: 320 }, containerRects, taskRects),
    ).toEqual({ overKey: 'container:h2', edge: 'after' });
  });
});

describe('ProjectBoardLayout & ProjectDetail feature gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePreferencesStore.setState({ features: {} });
    useSelectionStore.getState().clearSelection();
    useUiInteractionStore.setState({ expandedId: null, boardCanvasActive: false });
    mockHeadings = [makeHeading('h1', 'Design'), makeHeading('h2', 'Build')];
    mockTasks = [
      makeTask('t1', 'Draft wireframes', { headingId: 'h1' }),
      makeTask('t2', 'Implement board', { headingId: 'h2' }),
    ];
    mockProjects = [makeProject()];
  });

  it('keeps leftmost ungrouped column visible alongside heading columns and creates tasks under target heading', async () => {
    wrap(<ProjectBoardLayout projectId="p1" tasks={mockTasks} headings={mockHeadings} />);

    expect(screen.queryByTestId('project-board')).toBeInTheDocument();
    expect(document.querySelector('[data-board-column="ungrouped"]')).not.toBeNull();
    const designCol = document.querySelector('[data-board-column="h1"]') as HTMLElement;
    expect(designCol).not.toBeNull();
    expect(within(designCol).getByText('Draft wireframes')).toBeInTheDocument();

    const addBtn = within(designCol).getByRole('button', { name: /Add task|添加任务/i });
    await userEvent.click(addBtn);
    expect(mockCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.any(String), title: '', projectId: 'p1', headingId: 'h1' }),
      expect.anything(),
    );
  });

  it('creates a new heading column when clicking the trailing add-heading button', async () => {
    wrap(<ProjectBoardLayout projectId="p1" tasks={mockTasks} headings={mockHeadings} />);
    await userEvent.click(screen.getByRole('button', { name: /Add heading|新建项目分组标题/i }));
    expect(mockCreateHeading).toHaveBeenCalledWith({ projectId: 'p1', title: '' }, expect.anything());
  });

  it('gates ProjectDetail board view behind optional feature projectBoard without mutating viewMode', async () => {
    // Feature disabled by default -> renders list even though project.viewMode is BOARD
    const { rerender } = wrap(<ProjectDetail />);
    expect(screen.queryByTestId('project-board')).toBeNull();
    expect(screen.queryByRole('group', { name: /Switch project view|切换项目视图/i })).toBeNull();
    expect(useUiInteractionStore.getState().boardCanvasActive).toBe(false);

    // Enable optional feature -> renders board & view switcher
    usePreferencesStore.setState({ features: { projectBoard: true } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <AppDndProvider>
          <MemoryRouter initialEntries={['/projects/p1']}>
            <Routes>
              <Route path="/projects/:id" element={<ProjectDetail />} />
            </Routes>
          </MemoryRouter>
        </AppDndProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('project-board')).toBeInTheDocument();
    expect(useUiInteractionStore.getState().boardCanvasActive).toBe(true);
    const listBtn = screen.getByRole('button', { name: /List view|列表视图/i });
    await userEvent.click(listBtn);
    expect(mockUpdateProject).toHaveBeenCalledWith(
      { id: 'p1', data: { viewMode: ProjectViewMode.LIST } },
      expect.anything(),
    );
  });

  it('supports 2D arrow navigation and feature-gated viewMode toggle shortcut', async () => {
    usePreferencesStore.setState({ features: { projectBoard: true } });
    wrap(
      <>
        <KeyboardShortcuts />
        <ProjectDetail />
      </>,
    );

    useSelectionStore.getState().setSelection(['t1']);
    await userEvent.keyboard('{ArrowRight}');
    expect(useSelectionStore.getState().selectedIds).toEqual(['t2']);

    await userEvent.keyboard('{ArrowLeft}');
    expect(useSelectionStore.getState().selectedIds).toEqual(['t1']);

    // Web platform default for toggleProjectViewMode is Alt+Shift+B
    await userEvent.keyboard('{Alt>}{Shift>}B{/Shift}{/Alt}');
    expect(mockUpdateProject).toHaveBeenCalledWith({
      id: 'p1',
      data: { viewMode: ProjectViewMode.LIST },
    });
  });

  it('reproduces real dnd-kit drag across columns without oscillation or infinite updates', async () => {
    const colLefts: Record<string, number> = { ungrouped: 24, h1: 320, h2: 616 };
    const colWidth = 280;
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    let scrollLeft = 0;

    HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
      const colId = this.getAttribute('data-task-container');
      if (colId && colId in colLefts) {
        const cards = this.querySelectorAll('[data-sortable-task-id]');
        const h = cards.length > 0 ? cards.length * 64 - 8 : 4;
        const left = colLefts[colId] - scrollLeft;
        return new DOMRect(left, 140, colWidth, h);
      }
      const sectionCol = this.getAttribute('data-board-column');
      if (sectionCol && sectionCol in colLefts) {
        const cards = this.querySelectorAll('[data-sortable-task-id]');
        const h = 44 + (cards.length > 0 ? cards.length * 64 : 12) + 40;
        const left = colLefts[sectionCol] - scrollLeft;
        return new DOMRect(left - 8, 96, colWidth + 16, h);
      }
      const taskIdAttr = this.getAttribute('data-sortable-task-id');
      if (taskIdAttr) {
        const container = this.closest('[data-task-container]');
        const cId = container?.getAttribute('data-task-container') ?? 'ungrouped';
        const siblings = Array.from(container?.querySelectorAll('[data-sortable-task-id]') ?? []);
        const idx = Math.max(0, siblings.indexOf(this));
        const left = (colLefts[cId] ?? 24) - scrollLeft;
        return new DOMRect(left, 140 + idx * 64, colWidth, 56);
      }
      return origGetRect.call(this);
    };

    try {
      const tasks = [
        makeTask('t1', 'First task'),
        makeTask('t2', 'Second task', { headingId: 'h2' }),
      ];
      wrap(<ProjectBoardLayout projectId="p1" tasks={tasks} headings={mockHeadings} />);

      const card = document.querySelector('[data-sortable-task-id="t1"]') as HTMLElement;
      expect(card).not.toBeNull();

      await act(async () => {
        fireEvent.mouseDown(card, { button: 0, clientX: 100, clientY: 160 });
      });
      // Activate MouseSensor (distance >= 5)
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 110, clientY: 160 });
      });
      // Move across gap into empty h1 column
      for (const x of [250, 304, 312, 316, 340, 450, 610, 650, 450, 150]) {
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: x, clientY: 160 });
        });
      }
      // Simulate mid-drag horizontal scroll of the board (e.g. via autoScroll) and verify
      // live DOM rects target the real scrolled column (h2 is now at 416..696).
      scrollLeft = 200;
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 500, clientY: 160 });
      });
      const h2Col = document.querySelector('[data-board-column="h2"]') as HTMLElement;
      expect(h2Col.querySelector('[data-sortable-task-id="t1"]')).not.toBeNull();

      // Scroll back and drop in h1
      scrollLeft = 0;
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 400, clientY: 160 });
      });
      const h1Col = document.querySelector('[data-board-column="h1"]') as HTMLElement;
      expect(h1Col.querySelector('[data-sortable-task-id="t1"]')).not.toBeNull();

      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 400, clientY: 160 });
      });
      expect(mockReorderLayout).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect;
    }
  });
});
