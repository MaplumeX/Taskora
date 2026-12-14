import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProjectStatus, Start } from '@taskora/shared';
import type { AreaResponseDto, ProjectResponseDto } from '@taskora/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface DndHandlers {
  autoScroll?: {
    threshold?: { x?: number; y?: number };
    acceleration?: number;
    interval?: number;
  };
  collisionDetection?: (args: {
    active: { id: string };
    pointerCoordinates: { x: number; y: number } | null;
    droppableContainers: Array<{ id: string }>;
    droppableRects: Map<string, { top: number; height: number }>;
  }) => Array<{ id: unknown }>;
  measuring?: unknown;
  onDragStart?: (event: unknown) => void;
  onDragMove?: (event: unknown) => void;
  onDragOver?: (event: unknown) => void;
  onDragEnd?: (event: unknown) => void;
  onDragCancel?: () => void;
}

const harness = vi.hoisted(() => ({
  dndProps: null as DndHandlers | null,
  pointerCollisionIds: [] as string[],
  closestCollisionIds: [] as string[],
  sensorOptionsList: [] as Array<{
    activationConstraint?: { distance?: number; delay?: number; tolerance?: number };
  } | null>,
  reorderProjectsMutate: vi.fn(),
  updateProjectMutate: vi.fn(),
  reorderAreasMutate: vi.fn(),
  toastError: vi.fn(),
  createProjectMutate: vi.fn(),
}));

vi.mock('@dnd-kit/core', async () => {
  const ReactModule = await import('react');
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: DndHandlers & { children: React.ReactNode }) => {
      // React 生成组件栈（如 act 警告）时会无参调用祖先组件，忽略那次调用。
      if (props) harness.dndProps = props;
      return ReactModule.createElement('div', { 'data-testid': 'dnd-context' }, props.children);
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement('div', { 'data-testid': 'drag-overlay' }, children),
    closestCenter: ({ droppableContainers }: { droppableContainers: Array<{ id: string }> }) => {
      const candidates = new Set(droppableContainers.map(({ id }) => id));
      return harness.closestCollisionIds.filter((id) => candidates.has(id)).map((id) => ({ id }));
    },
    pointerWithin: ({ droppableContainers }: { droppableContainers: Array<{ id: string }> }) => {
      const candidates = new Set(droppableContainers.map(({ id }) => id));
      return harness.pointerCollisionIds.filter((id) => candidates.has(id)).map((id) => ({ id }));
    },
    useDroppable: () => ({ setNodeRef: () => undefined }),
    useSensor: (
      _sensor: unknown,
      options?: {
        activationConstraint?: { distance?: number; delay?: number; tolerance?: number };
      },
    ) => {
      harness.sensorOptionsList.push(options ?? null);
      return {};
    },
    useSensors: (...sensors: unknown[]) => sensors,
  };
});

vi.mock('@dnd-kit/sortable', async () => {
  const ReactModule = await import('react');
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable');
  return {
    ...actual,
    SortableContext: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
    useSortable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: () => undefined,
      transform: null,
      transition: undefined,
      isDragging: false,
    }),
  };
});

vi.mock('@/components/project/ProjectItem', async () => {
  const ReactModule = await import('react');
  return {
    ProjectItem: ({ project: current }: { project: ProjectResponseDto }) =>
      ReactModule.createElement(
        'button',
        { type: 'button', 'data-project-item': current.id },
        current.title,
      ),
  };
});

// 区域行的右键菜单（AreaContextMenu）在 AreaMoreMenu 的测试里覆盖。
vi.mock('@/components/area/AreaMoreMenu', () => ({
  AreaContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('sonner', () => ({ toast: { error: harness.toastError } }));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useReorderProjects: () => ({ mutate: harness.reorderProjectsMutate }),
  useUpdateProject: () => ({ mutate: harness.updateProjectMutate }),
  useReorderAreas: () => ({ mutate: harness.reorderAreasMutate }),
  useCreateProject: () => ({ mutate: harness.createProjectMutate }),
}));

import { useSidebarSelectionStore } from '@taskora/api';
import { SidebarProjectSection } from './SidebarProjectSection';
import { AppDndProvider } from '../../lib/appDnd';

function area(id: string): AreaResponseDto {
  return {
    id,
    title: `Area ${id}`,
    notes: null,
    tags: [],
    createdAt: '2026-08-09T00:00:00.000Z',
    updatedAt: '2026-08-09T00:00:00.000Z',
  };
}

function project(id: string, areaId: string | null): ProjectResponseDto {
  return {
    id,
    title: `Project ${id}`,
    notes: null,
    areaId,
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    scheduledDate: null,
    dueDate: null,
    completedAt: null,
    trashedAt: null,
    tags: [],
    taskTotalCount: 0,
    taskCompletedCount: 0,
    createdAt: '2026-08-09T00:00:00.000Z',
    updatedAt: '2026-08-09T00:00:00.000Z',
  };
}

const areas = [area('a'), area('b')];
const projects = [project('s', null), project('a1', 'a'), project('a2', 'a'), project('b1', 'b')];

function renderSection(
  currentProjects: ProjectResponseDto[] = projects,
  currentAreas: AreaResponseDto[] = areas,
) {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <SidebarProjectSection projects={currentProjects} areas={currentAreas} />
    </MemoryRouter>,
    // 侧边栏排序登记在应用壳的共享拖拽上下文里（ADR 2026-10-07-single-app-level-dnd-context）。
    { wrapper: AppDndProvider },
  );
}

function handlers() {
  if (!harness.dndProps) throw new Error('DndContext was not rendered');
  return harness.dndProps;
}

function startProjectDrag(id: string) {
  act(() => handlers().onDragStart?.({ active: { id: `proj:${id}` } }));
}

function dragOver(activeId: string, overId: string) {
  act(() => {
    handlers().onDragOver?.({
      active: { id: `proj:${activeId}` },
      over: { id: overId },
    });
  });
}

function detectProjectTarget(
  activeId: string,
  collisionIds: string[],
  pointerY = 20,
  rects: Array<[string, { top: number; height: number }]> = [],
) {
  harness.pointerCollisionIds = collisionIds;
  let collisions: Array<{ id: unknown }> = [];
  act(() => {
    collisions =
      handlers().collisionDetection?.({
        active: { id: `proj:${activeId}` },
        pointerCoordinates: { x: 10, y: pointerY },
        droppableContainers: collisionIds.map((id) => ({ id })),
        droppableRects: new Map(rects),
      }) ?? [];
  });
  return collisions.map(({ id }) => id);
}

function endProjectDrag(activeId: string, overId: string | null) {
  act(() => {
    handlers().onDragEnd?.({
      active: { id: `proj:${activeId}` },
      over: overId ? { id: overId } : null,
    });
  });
}

beforeEach(() => {
  harness.dndProps = null;
  harness.pointerCollisionIds = [];
  harness.closestCollisionIds = [];
  harness.sensorOptionsList = [];
  harness.reorderProjectsMutate.mockReset();
  harness.updateProjectMutate.mockReset();
  harness.reorderAreasMutate.mockReset();
  harness.toastError.mockReset();
  harness.createProjectMutate.mockReset();
  useSidebarSelectionStore.setState({ ids: [], anchorId: null, order: [] });
});

describe('SidebarProjectSection project drag preview', () => {
  it('shows a compact overlay and a local placeholder without mutating on hover', () => {
    renderSection();
    startProjectDrag('s');
    dragOver('s', 'proj:a2');

    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    expect(harness.updateProjectMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-placeholder-s')).toBeInTheDocument();
    expect(within(screen.getByTestId('drag-overlay')).getByText('Project s')).toBeInTheDocument();
    expect(screen.getByTestId('drag-overlay').firstElementChild).toHaveAttribute('inert');
    const target = document.querySelector('[data-project-container="a"]') as HTMLElement;
    expect(within(target).getByTestId('project-placeholder-s')).toBeInTheDocument();
    expect(
      Array.from(target.children).map((child) => (child as HTMLElement).dataset.sortableProjectId),
    ).toEqual(['a1', 's', 'a2']);
  });

  it('prioritizes project rows and updates before/after within the same target', () => {
    renderSection();
    startProjectDrag('s');

    expect(
      detectProjectTarget('s', ['area:a', 'project-container:a', 'proj:a2'], 20, [
        ['proj:a2', { top: 10, height: 40 }],
      ]),
    ).toEqual(['proj:a2']);
    dragOver('s', 'proj:a2');

    const target = document.querySelector('[data-project-container="a"]') as HTMLElement;
    expect(
      Array.from(target.children).map((child) => (child as HTMLElement).dataset.sortableProjectId),
    ).toEqual(['a1', 's', 'a2']);

    detectProjectTarget('s', ['area:a', 'project-container:a', 'proj:a2'], 31, [
      ['proj:a2', { top: 10, height: 40 }],
    ]);
    act(() => handlers().onDragMove?.({ active: { id: 'proj:s' } }));
    expect(
      Array.from(target.children).map((child) => (child as HTMLElement).dataset.sortableProjectId),
    ).toEqual(['a1', 'a2', 's']);

    endProjectDrag('s', 'proj:a2');
    expect(harness.updateProjectMutate).toHaveBeenCalledTimes(1);
    act(() => harness.updateProjectMutate.mock.calls[0][1].onSuccess());
    expect(harness.reorderProjectsMutate).toHaveBeenCalledWith(
      ['a1', 'a2', 's', 'b1'],
      expect.any(Object),
    );
  });

  it('keeps same-container persistence to one reorder and skips a no-op', () => {
    renderSection();
    startProjectDrag('a1');
    detectProjectTarget('a1', ['proj:a2'], 31, [['proj:a2', { top: 10, height: 40 }]]);
    dragOver('a1', 'proj:a2');
    endProjectDrag('a1', 'proj:a2');

    expect(harness.updateProjectMutate).not.toHaveBeenCalled();
    expect(harness.reorderProjectsMutate).toHaveBeenCalledTimes(1);
    expect(harness.reorderProjectsMutate).toHaveBeenCalledWith(
      ['s', 'a2', 'a1', 'b1'],
      expect.any(Object),
    );

    harness.reorderProjectsMutate.mockClear();
    startProjectDrag('a1');
    dragOver('a1', 'proj:a1');
    endProjectDrag('a1', 'proj:a1');
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
  });

  it('accepts an area project in an empty standalone container', () => {
    renderSection([project('a1', 'a')]);
    startProjectDrag('a1');
    dragOver('a1', 'project-container:standalone');

    const standalone = document.querySelector(
      '[data-project-container="standalone"]',
    ) as HTMLElement;
    expect(within(standalone).getByTestId('project-placeholder-a1')).toBeInTheDocument();

    endProjectDrag('a1', 'project-container:standalone');
    expect(harness.updateProjectMutate).toHaveBeenCalledWith(
      { id: 'a1', data: { areaId: null } },
      expect.any(Object),
    );
  });

  it('uses the section heading as the first standalone slot without reserving empty space', () => {
    renderSection([project('a1', 'a')]);
    startProjectDrag('a1');

    const standalone = document.querySelector(
      '[data-project-container="standalone"]',
    ) as HTMLElement;
    expect(standalone).not.toHaveClass('min-h-8');

    dragOver('a1', 'project-heading:standalone');
    expect(within(standalone).getByTestId('project-placeholder-a1')).toBeInTheDocument();

    endProjectDrag('a1', 'project-heading:standalone');
    expect(harness.updateProjectMutate).toHaveBeenCalledWith(
      { id: 'a1', data: { areaId: null } },
      expect.any(Object),
    );
  });

  it('accepts the final slot of an empty expanded area container', () => {
    renderSection([project('s', null)]);
    startProjectDrag('s');
    dragOver('s', 'project-container:b');

    expect(
      within(document.querySelector('[data-project-container="b"]') as HTMLElement).getByTestId(
        'project-placeholder-s',
      ),
    ).toBeInTheDocument();
  });

  it('uses an area heading as its first slot, including an empty collapsed area', () => {
    renderSection([project('s', null)]);
    const collapseButtons = screen.getAllByRole('button', { name: 'nav:collapse' });
    fireEvent.click(collapseButtons[1]);

    startProjectDrag('s');
    dragOver('s', 'area:b');

    expect(document.querySelector('[data-project-container="b"]')).toBeNull();
    expect(screen.getByTestId('project-placeholder-s')).toBeInTheDocument();
    endProjectDrag('s', 'area:b');
    expect(harness.updateProjectMutate).toHaveBeenCalledWith(
      { id: 's', data: { areaId: 'b' } },
      expect.any(Object),
    );
  });

  it('keeps the last valid preview outside, then replaces it after re-entry', () => {
    renderSection();
    startProjectDrag('s');
    dragOver('s', 'area:b');

    detectProjectTarget('s', []);
    act(() => handlers().onDragOver?.({ active: { id: 'proj:s' }, over: null }));
    expect(
      within(document.querySelector('[data-project-container="b"]') as HTMLElement).getByTestId(
        'project-placeholder-s',
      ),
    ).toBeInTheDocument();

    dragOver('s', 'area:a');
    detectProjectTarget('s', []);
    endProjectDrag('s', null);

    expect(harness.updateProjectMutate).toHaveBeenCalledWith(
      { id: 's', data: { areaId: 'a' } },
      expect.any(Object),
    );
  });

  it('does not persist an outside drop before any changed placement', () => {
    renderSection();
    startProjectDrag('s');
    detectProjectTarget('s', []);
    endProjectDrag('s', null);

    expect(harness.updateProjectMutate).not.toHaveBeenCalled();
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    expect(
      within(
        document.querySelector('[data-project-container="standalone"]') as HTMLElement,
      ).getByText('Project s'),
    ).toBeInTheDocument();
  });

  it('restores the latest server props on cancel without persistence', () => {
    const view = renderSection();
    startProjectDrag('s');
    dragOver('s', 'area:b');

    const remoteProjects = [
      project('s', null),
      project('a1', 'a'),
      project('a2', 'b'),
      project('b1', 'b'),
    ];
    view.rerender(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SidebarProjectSection projects={remoteProjects} areas={areas} />
      </MemoryRouter>,
    );
    expect(
      within(document.querySelector('[data-project-container="b"]') as HTMLElement).getByTestId(
        'project-placeholder-s',
      ),
    ).toBeInTheDocument();

    act(() => handlers().onDragCancel?.());
    expect(harness.updateProjectMutate).not.toHaveBeenCalled();
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    expect(
      within(
        document.querySelector('[data-project-container="standalone"]') as HTMLElement,
      ).getByText('Project s'),
    ).toBeInTheDocument();
    expect(
      within(document.querySelector('[data-project-container="b"]') as HTMLElement).getByText(
        'Project a2',
      ),
    ).toBeInTheDocument();
  });
});

describe('SidebarProjectSection persistence and area isolation', () => {
  it('does not reorder after a cross-container ownership update fails', () => {
    renderSection();
    startProjectDrag('s');
    dragOver('s', 'area:b');
    endProjectDrag('s', 'area:b');

    act(() => harness.updateProjectMutate.mock.calls[0][1].onError());
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    expect(harness.toastError).toHaveBeenCalledWith('common:saveFailed');
    expect(
      within(
        document.querySelector('[data-project-container="standalone"]') as HTMLElement,
      ).getByText('Project s'),
    ).toBeInTheDocument();
  });

  it('restores the frozen pre-mutation layout if cross-container reorder fails', () => {
    const view = renderSection();
    startProjectDrag('s');
    dragOver('s', 'area:b');
    endProjectDrag('s', 'area:b');
    act(() => harness.updateProjectMutate.mock.calls[0][1].onSuccess());

    view.rerender(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SidebarProjectSection
          projects={[project('s', 'b'), project('a1', 'a'), project('a2', 'a'), project('b1', 'b')]}
          areas={areas}
        />
      </MemoryRouter>,
    );
    act(() => harness.reorderProjectsMutate.mock.calls[0][1].onError());

    expect(
      within(
        document.querySelector('[data-project-container="standalone"]') as HTMLElement,
      ).getByText('Project s'),
    ).toBeInTheDocument();
    expect(harness.toastError).toHaveBeenCalledWith('common:saveFailed');
  });

  it('restores the server layout and toasts when reorder fails', () => {
    renderSection();
    startProjectDrag('a1');
    detectProjectTarget('a1', ['proj:a2'], 31, [['proj:a2', { top: 10, height: 40 }]]);
    dragOver('a1', 'proj:a2');
    endProjectDrag('a1', 'proj:a2');

    act(() => harness.reorderProjectsMutate.mock.calls[0][1].onError());
    const areaContainer = document.querySelector('[data-project-container="a"]') as HTMLElement;
    expect(
      within(areaContainer)
        .getAllByText(/^Project a[12]$/)
        .map((node) => node.textContent),
    ).toEqual(['Project a1', 'Project a2']);
    expect(harness.toastError).toHaveBeenCalledWith('common:saveFailed');
  });

  it('filters area dragging to area targets and preserves one area reorder mutation', () => {
    renderSection();
    harness.closestCollisionIds = ['proj:a1', 'project-container:a', 'area:a'];

    let collisions: Array<{ id: unknown }> = [];
    act(() => {
      collisions =
        handlers().collisionDetection?.({
          active: { id: 'area:b' },
          pointerCoordinates: { x: 10, y: 20 },
          droppableContainers: harness.closestCollisionIds.map((id) => ({ id })),
          droppableRects: new Map(),
        }) ?? [];
    });
    expect(collisions.map(({ id }) => id)).toEqual(['area:a']);

    act(() => {
      handlers().onDragStart?.({ active: { id: 'area:b' } });
      handlers().onDragEnd?.({ active: { id: 'area:b' }, over: { id: 'area:a' } });
    });
    expect(harness.reorderAreasMutate).toHaveBeenCalledTimes(1);
    expect(harness.reorderAreasMutate).toHaveBeenCalledWith(['b', 'a']);
    expect(harness.updateProjectMutate).not.toHaveBeenCalled();
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
  });

  it('keeps mouse 5px activation, touch delayed activation, explicit measuring, and untinted containers', () => {
    renderSection();

    const constraints = harness.sensorOptionsList.map((o) => o?.activationConstraint);
    expect(constraints).toContainEqual({ distance: 5 });
    expect(constraints).toContainEqual({ delay: 300, tolerance: 8 });
    expect(handlers().measuring).toBeDefined();
    document.querySelectorAll('[data-project-container]').forEach((container) => {
      expect(container).not.toHaveClass('bg-muted/60');
    });
    expect(screen.getByRole('link', { name: /Area a/ })).toHaveAttribute('href', '/areas/a');
  });

  it('tames auto-scroll so edge drags do not run away', () => {
    renderSection();
    // 共享拖拽上下文：侧边栏的拖拽开始后才换用侧边栏的自动滚动参数。
    startProjectDrag('a1');

    // dnd-kit 默认（20% 边缘区 + interval 5ms + acceleration 10）在侧边栏
    // ScrollArea 里会把底部边缘区的拖拽变成 ~2000px/s 的失控狂滚，
    // 占位符扫过整列、drop 落到相邻区域。锁定收敛后的参数。
    expect(handlers().autoScroll).toEqual({
      threshold: { x: 0.2, y: 0.06 },
      acceleration: 4,
      interval: 20,
    });
  });
});

describe('SidebarProjectSection later projects', () => {
  const later = (
    id: string,
    areaId: string | null,
    start: Start,
    scheduledDate: string | null = null,
  ): ProjectResponseDto => ({ ...project(id, areaId), start, scheduledDate });

  it('隐藏稍后项目；无区域稍后项目汇总为列表末尾的入口', () => {
    renderSection([
      project('s', null),
      later('ls', null, Start.SOMEDAY),
      later('lf', null, Start.ANYTIME, '2099-01-01'),
      later('la', 'a', Start.SOMEDAY),
      project('a1', 'a'),
    ]);

    for (const id of ['ls', 'lf', 'la']) {
      expect(screen.queryByText(`Project ${id}`)).not.toBeInTheDocument();
    }
    const entry = screen.getByRole('link', { name: 'project:laterProjectCount' });
    expect(entry).toHaveAttribute('href', '/later-projects');
    // 紧跟在无区域项目容器之后、区域之前；不在可排序容器里
    const standalone = document.querySelector(
      '[data-project-container="standalone"]',
    ) as HTMLElement;
    expect(standalone.nextElementSibling).toBe(entry);
    expect(within(standalone).queryByRole('link')).not.toBeInTheDocument();
  });

  it('日期已到的项目、已完成项目不计入；没有无区域稍后项目时不显示入口', () => {
    renderSection([
      later('past', null, Start.ANYTIME, '2020-01-01'),
      { ...later('done', null, Start.SOMEDAY), status: ProjectStatus.COMPLETED },
      later('la', 'a', Start.SOMEDAY),
    ]);
    expect(screen.getByText('Project past')).toBeInTheDocument();
    expect(screen.queryByText('Project done')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'project:laterProjectCount' }),
    ).not.toBeInTheDocument();
  });

  it('排序持久化保留隐藏项目的槽位', () => {
    renderSection([
      { ...project('s', null), position: 'a0' },
      { ...later('ls', null, Start.SOMEDAY), position: 'a1' },
      { ...project('t', null), position: 'a2' },
    ]);
    startProjectDrag('t');
    detectProjectTarget('t', ['proj:s'], 11, [['proj:s', { top: 10, height: 40 }]]);
    dragOver('t', 'proj:s');
    endProjectDrag('t', 'proj:s');

    expect(harness.reorderProjectsMutate).toHaveBeenCalledWith(
      ['t', 'ls', 's'],
      expect.any(Object),
    );
  });
});

describe('SidebarProjectSection — Magic Plus（手机首页）', () => {
  function renderHome() {
    return render(
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route
            path="/home"
            element={<SidebarProjectSection projects={projects} areas={areas} magicPlus />}
          />
          <Route path="/projects/:id" element={<div data-testid="project-page" />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: AppDndProvider },
    );
  }

  function dropMagicPlus(overId: string, pointerY = 30, delta = { x: -40, y: -400 }) {
    act(() => handlers().onDragStart?.({ active: { id: 'magic-plus' } }));
    harness.pointerCollisionIds = [overId];
    act(() => {
      handlers().collisionDetection?.({
        active: { id: 'magic-plus' },
        pointerCoordinates: { x: 10, y: pointerY },
        droppableContainers: [{ id: overId }],
        droppableRects: new Map([[overId, { top: 0, height: 40 }]]),
      });
      handlers().onDragOver?.({ active: { id: 'magic-plus' }, over: { id: overId } });
    });
    harness.pointerCollisionIds = [];
    act(() => {
      handlers().onDragEnd?.({ active: { id: 'magic-plus' }, over: { id: overId }, delta });
    });
  }

  it('dropped between two projects of an area creates a project there and opens it', () => {
    renderHome();
    dropMagicPlus('proj:a1');

    expect(harness.createProjectMutate).toHaveBeenCalledWith(
      { title: '', areaId: 'a' },
      expect.any(Object),
    );
    act(() => {
      harness.createProjectMutate.mock.calls[0][1].onSuccess(project('new', 'a'));
    });
    expect(harness.reorderProjectsMutate).toHaveBeenCalledWith(['s', 'a1', 'new', 'a2', 'b1']);
    expect(screen.getByTestId('project-page')).toBeInTheDocument();
  });

  it('dropped among projects without an area creates a top-level project', () => {
    renderHome();
    dropMagicPlus('project-heading:standalone');
    expect(harness.createProjectMutate).toHaveBeenCalledWith({ title: '' }, expect.any(Object));
  });

  it('dragging back to the button cancels and removes the gap', () => {
    renderHome();
    dropMagicPlus('proj:a1', 30, { x: 5, y: -10 });
    expect(harness.createProjectMutate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('project-placeholder-magic-plus-draft')).toBeNull();
  });

  it('a failed create removes the gap', () => {
    renderHome();
    dropMagicPlus('proj:a1');
    act(() => {
      harness.createProjectMutate.mock.calls[0][1].onError(new Error('offline'));
    });
    expect(harness.toastError).toHaveBeenCalled();
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('project-placeholder-magic-plus-draft')).toBeNull();
  });

  it('the desktop sidebar (no magicPlus) ignores Magic Plus', () => {
    renderSection();
    act(() => handlers().onDragStart?.({ active: { id: 'magic-plus' } }));
    expect(screen.queryByTestId('project-placeholder-magic-plus-draft')).toBeNull();
  });
});

describe('SidebarProjectSection — 多选整组拖拽', () => {
  function containerTexts(id: string) {
    const container = document.querySelector(`[data-project-container="${id}"]`) as HTMLElement;
    return within(container)
      .queryAllByText(/^Project /)
      .map((node) => node.textContent);
  }

  it('拖动多选中的项目：组员收起，松手后整组按顺序落在落点并各自改归属', () => {
    renderSection();
    act(() => useSidebarSelectionStore.setState({ ids: ['a1', 's'] }));
    startProjectDrag('a1');

    // 拖拽开始之后的 effect 里收起组员 s
    expect(containerTexts('standalone')).toEqual([]);
    expect(screen.getByTestId('drag-count-badge')).toHaveTextContent('2');

    dragOver('a1', 'area:b');
    endProjectDrag('a1', 'area:b');

    expect(containerTexts('b')).toEqual(['Project s', 'Project a1', 'Project b1']);
    expect(harness.updateProjectMutate.mock.calls.map(([arg]) => arg)).toEqual([
      { id: 's', data: { areaId: 'b' } },
      { id: 'a1', data: { areaId: 'b' } },
    ]);
    // 归属都写完才写顺序
    act(() => harness.updateProjectMutate.mock.calls[0][1].onSuccess());
    expect(harness.reorderProjectsMutate).not.toHaveBeenCalled();
    act(() => harness.updateProjectMutate.mock.calls[1][1].onSuccess());
    expect(harness.reorderProjectsMutate).toHaveBeenCalledTimes(1);
    expect(harness.reorderProjectsMutate.mock.calls[0][0]).toEqual(['a2', 's', 'a1', 'b1']);
  });

  it('取消拖拽复原组员', () => {
    renderSection();
    act(() => useSidebarSelectionStore.setState({ ids: ['a1', 's'] }));
    startProjectDrag('a1');
    act(() => handlers().onDragCancel?.());
    expect(containerTexts('standalone')).toEqual(['Project s']);
    expect(containerTexts('a')).toEqual(['Project a1', 'Project a2']);
  });

  it('拖动多选之外的项目只拖它自己', () => {
    renderSection();
    act(() => useSidebarSelectionStore.setState({ ids: ['a1', 's'] }));
    startProjectDrag('b1');
    expect(containerTexts('standalone')).toEqual(['Project s']);
    expect(screen.queryByTestId('drag-count-badge')).toBeNull();
  });
});
