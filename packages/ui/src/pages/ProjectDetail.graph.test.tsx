import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  ProjectStatus,
  ProjectViewMode,
  Start,
  TaskStatus,
  type ProjectResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';

const mutateUpdateProject = vi.fn();
let mockBoardEnabled = false;
let mockDepsEnabled = false;
let mockProject: ProjectResponseDto;
let mockTasks: TaskResponseDto[] = [];
let capturedGraphHiddenTaskIds: ReadonlySet<string> | null | undefined;

vi.mock('@taskora/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taskora/api')>();
  return {
    ...actual,
    markNewInTodaySeen: vi.fn(),
    useFeatureEnabled: (id: string) => {
      if (id === 'projectBoard') return mockBoardEnabled;
      if (id === 'taskDependencies') return mockDepsEnabled;
      return false;
    },
    useProjectsQuery: () => ({ data: [mockProject] }),
    useProjectQuery: () => ({ data: mockProject, isLoading: false, isError: false }),
    useTasksQuery: () => ({ data: mockTasks, isLoading: false, isError: false }),
    useProjectHeadingsQuery: () => ({ data: [], isLoading: false, isError: false }),
    useUpdateProject: () => ({ mutate: mutateUpdateProject }),
    useEffectiveTags: () => ({ ofTask: () => [], ofProject: () => [] }),
    useLaterTaskKind: () => () => null,
  };
});

vi.mock('@/components/project/ProjectGraphLayout', () => ({
  ProjectGraphLayout: ({
    hiddenTaskIds,
  }: {
    hiddenTaskIds?: ReadonlySet<string> | null;
  }) => {
    capturedGraphHiddenTaskIds = hiddenTaskIds;
    return <div data-testid="mock-graph-layout" />;
  },
}));
vi.mock('@/components/project/ProjectBoardLayout', () => ({
  ProjectBoardLayout: () => <div data-testid="mock-board-layout" />,
}));
vi.mock('@/components/project/ProjectTaskLayout', () => ({
  ProjectTaskLayout: () => <div data-testid="mock-list-layout" />,
}));
vi.mock('@/components/project/ProjectSettledDrawer', () => ({
  ProjectSettledDrawer: () => null,
}));
vi.mock('@/components/project/ProjectSettledTasks', () => ({
  ProjectSettledTasks: () => null,
}));
vi.mock('@/components/project/ProjectContextMenu', () => ({
  ProjectMoreMenu: () => null,
}));
vi.mock('@/components/project/ProjectMetaRow', () => ({
  ProjectMetaRow: () => null,
}));
vi.mock('@/components/project/useProjectCompletion', () => ({
  useProjectCompletion: () => ({ toggle: vi.fn(), dialog: null }),
}));
vi.mock('@/components/common/MarkdownNotesEditor', () => ({
  MarkdownNotesEditor: () => null,
}));
vi.mock('@/components/tags/TagFilterBar', () => ({
  TagFilterBar: () => null,
  useTagFilter: (items: unknown[]) => ({ visible: items, filtering: false, bar: {} }),
}));

import { useUiInteractionStore } from '@taskora/api';
import ProjectDetail from './ProjectDetail';

function renderProjectPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/projects/p-1']}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProjectDetail viewMode gating (List / Board / Graph)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBoardEnabled = false;
    mockDepsEnabled = false;
    mockTasks = [];
    capturedGraphHiddenTaskIds = undefined;
    mockProject = {
      id: 'p-1',
      title: 'Launch',
      notes: null,
      status: ProjectStatus.ACTIVE,
      start: Start.ANYTIME,
      scheduledDate: null,
      dueDate: null,
      repeatRule: null,
      repeatSourceId: null,
      completedAt: null,
      trashedAt: null,
      areaId: null,
      viewMode: ProjectViewMode.GRAPH,
      hideLaterItems: false,
      hideBlockedItems: false,
      taskTotalCount: 0,
      taskCompletedCount: 0,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    };
  });

  it('falls back to List and hides switcher when both optional features are disabled', () => {
    renderProjectPage();
    expect(screen.getByTestId('mock-list-layout')).toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(useUiInteractionStore.getState().graphCanvasActive).toBe(false);
  });

  it('shows List | Graph when only taskDependencies is enabled and activates graphCanvasActive', () => {
    mockDepsEnabled = true;
    renderProjectPage();
    expect(screen.getByTestId('mock-graph-layout')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /List view|列表视图/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Board view|看板视图/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dependency graph|依赖图视图/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(useUiInteractionStore.getState().graphCanvasActive).toBe(true);
  });

  it('shows all three modes when both projectBoard and taskDependencies are enabled and switches to GRAPH', () => {
    mockBoardEnabled = true;
    mockDepsEnabled = true;
    mockProject = { ...mockProject, viewMode: ProjectViewMode.LIST };
    renderProjectPage();
    expect(screen.getByRole('button', { name: /Board view|看板视图/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Dependency graph|依赖图视图/i }));
    expect(mutateUpdateProject).toHaveBeenCalledWith(
      { id: 'p-1', data: { viewMode: ProjectViewMode.GRAPH } },
      expect.any(Object),
    );
  });

  it('omits notes/later/blocked toggles and ignores hideLaterItems & hideBlockedItems in GRAPH mode', () => {
    mockDepsEnabled = true;
    mockProject = {
      ...mockProject,
      viewMode: ProjectViewMode.GRAPH,
      hideLaterItems: true,
      hideBlockedItems: true,
    };
    mockTasks = [
      {
        id: 't-blocked',
        title: 'Blocked Task',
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
        projectId: 'p-1',
        headingId: null,
        areaId: null,
        blockedByIds: ['t-pred'],
        blockedBy: [
          {
            id: 't-pred',
            title: 'Predecessor',
            status: TaskStatus.ACTIVE,
            trashedAt: null,
            projectId: 'p-1',
            areaId: null,
          },
        ],
        blocks: [],
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
      },
    ];
    renderProjectPage();
    expect(screen.getByTestId('mock-graph-layout')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /blocked|被阻塞/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /later|稍后/i })).not.toBeInTheDocument();
    expect(capturedGraphHiddenTaskIds).toBeUndefined();
  });
});
