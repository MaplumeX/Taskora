import { arrayMove } from '@dnd-kit/sortable';
import type {
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  ReorderProjectHeadingLayoutDto,
  TaskResponseDto,
} from '@taskora/shared';

import { expandDragGroup } from '../../lib/dnd';

export const UNGROUPED = 'ungrouped';
export type ContainerId = typeof UNGROUPED | string;

export type TaskPlacementEdge = 'before' | 'after';

export interface TaskPlacement {
  containerId: ContainerId;
  index: number;
}

export interface BoardRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface BoardTaskCollisionResult {
  overKey: string;
  edge: TaskPlacementEdge;
}

export interface LayoutState {
  headingIds: string[];
  containers: Record<ContainerId, string[]>;
  /** 区域页各容器（UNGROUPED / Heading）内的项目 id；项目页省略以保持结构不变。 */
  projectContainers?: Record<ContainerId, string[]>;
}

export function normalizeLayout(
  tasks: TaskResponseDto[],
  headings: ProjectHeadingResponseDto[],
  projects?: ProjectResponseDto[],
): LayoutState {
  const headingIds = headings.map((heading) => heading.id);
  const knownHeadings = new Set(headingIds);
  const containers: Record<string, string[]> = { [UNGROUPED]: [] };
  headingIds.forEach((id) => {
    containers[id] = [];
  });
  tasks.forEach((task) => {
    const container =
      task.headingId && knownHeadings.has(task.headingId) ? task.headingId : UNGROUPED;
    containers[container].push(task.id);
  });
  if (projects === undefined) return { headingIds, containers };
  const projectContainers: Record<string, string[]> = { [UNGROUPED]: [] };
  headingIds.forEach((id) => {
    projectContainers[id] = [];
  });
  projects.forEach((project) => {
    const container =
      project.headingId && knownHeadings.has(project.headingId) ? project.headingId : UNGROUPED;
    projectContainers[container].push(project.id);
  });
  return { headingIds, containers, projectContainers };
}

/** 过滤后的显示布局：容器只留可见任务与项目，既无可见任务也无可见项目的 Heading 去掉。 */
export function filterLayout(
  layout: LayoutState,
  visible: ReadonlySet<string>,
  visibleProjects?: ReadonlySet<string> | null,
): LayoutState {
  const containers = Object.fromEntries(
    Object.entries(layout.containers).map(([id, ids]) => [id, ids.filter((t) => visible.has(t))]),
  );
  const projectContainers = layout.projectContainers
    ? Object.fromEntries(
        Object.entries(layout.projectContainers).map(([id, ids]) => [
          id,
          visibleProjects ? ids.filter((p) => visibleProjects.has(p)) : ids,
        ]),
      )
    : undefined;
  return {
    headingIds: layout.headingIds.filter(
      (id) => (containers[id] ?? []).length > 0 || (projectContainers?.[id] ?? []).length > 0,
    ),
    containers,
    ...(projectContainers ? { projectContainers } : {}),
  };
}

function mergeContainerSlots(
  full: Record<ContainerId, string[]>,
  visible: Record<ContainerId, string[]>,
  headingIds: readonly string[],
): Record<ContainerId, string[]> {
  const shown = new Set(Object.values(visible).flat());
  const containers: Record<ContainerId, string[]> = {};
  for (const id of [UNGROUPED, ...headingIds]) {
    const queue = [...(visible[id] ?? [])];
    const merged: string[] = [];
    for (const itemId of full[id] ?? []) {
      if (!shown.has(itemId)) merged.push(itemId);
      else if (queue.length > 0) merged.push(queue.shift()!);
    }
    containers[id] = [...merged, ...queue];
  }
  return containers;
}

/**
 * 把只含可见条目的布局合并回全量布局（Hide Later Items）：Heading 顺序取
 * `visible`；每个容器里隐藏任务 / 隐藏稍后项目留在原槽位，可见条目按新顺序
 * 依次填回可见槽位，多出的接在末尾。
 */
export function mergeHiddenTasks(full: LayoutState, visible: LayoutState): LayoutState {
  const containers = mergeContainerSlots(full.containers, visible.containers, visible.headingIds);
  const projectContainers =
    full.projectContainers && visible.projectContainers
      ? mergeContainerSlots(full.projectContainers, visible.projectContainers, visible.headingIds)
      : visible.projectContainers;
  return {
    headingIds: visible.headingIds,
    containers,
    ...(projectContainers ? { projectContainers } : {}),
  };
}

export function serializeLayout(
  owner: string | { projectId?: string; areaId?: string },
  layout: LayoutState,
  layoutProjectIds?: ReadonlySet<string>,
): ReorderProjectHeadingLayoutDto {
  const ownerFields =
    typeof owner === 'string'
      ? { projectId: owner }
      : owner.projectId
        ? { projectId: owner.projectId }
        : { areaId: owner.areaId };
  const projectContainers = layout.projectContainers;
  const pickProjects = (ids: string[] | undefined) => {
    const list = ids ?? [];
    return layoutProjectIds ? list.filter((id) => layoutProjectIds.has(id)) : list;
  };
  return {
    ...ownerFields,
    ungroupedTaskIds: layout.containers[UNGROUPED] ?? [],
    ...(projectContainers ? { ungroupedProjectIds: pickProjects(projectContainers[UNGROUPED]) } : {}),
    groups: layout.headingIds.map((headingId) => ({
      headingId,
      taskIds: layout.containers[headingId] ?? [],
      ...(projectContainers ? { projectIds: pickProjects(projectContainers[headingId]) } : {}),
    })),
  };
}

export function taskId(id: string) {
  return `task:${id}`;
}

export function projectId(id: string) {
  return `project:${id}`;
}

export function headingId(id: string) {
  return `heading:${id}`;
}

export function containerId(id: ContainerId) {
  return `container:${id}`;
}

export function findTaskContainer(layout: LayoutState, id: string) {
  return Object.keys(layout.containers).find((container) =>
    layout.containers[container].includes(id),
  );
}

export function findProjectContainer(layout: LayoutState, id: string) {
  if (!layout.projectContainers) return undefined;
  return Object.keys(layout.projectContainers).find((container) =>
    layout.projectContainers![container].includes(id),
  );
}

/** 键盘重排后的布局：按新行序（Heading 行 + 项目行 + 任务行）重新分配各容器。 */
export function layoutFromRowOrder(layout: LayoutState, rowIds: readonly string[]): LayoutState {
  const known = new Set(layout.headingIds);
  const knownProjects = layout.projectContainers
    ? new Set(Object.values(layout.projectContainers).flat())
    : null;
  const containers: Record<string, string[]> = { [UNGROUPED]: [] };
  const projectContainers: Record<string, string[]> | undefined = layout.projectContainers
    ? { [UNGROUPED]: [] }
    : undefined;
  layout.headingIds.forEach((id) => {
    containers[id] = [];
    if (projectContainers) projectContainers[id] = [];
  });
  const headingIds: string[] = [];
  let current: ContainerId = UNGROUPED;
  for (const id of rowIds) {
    if (known.has(id)) {
      headingIds.push(id);
      current = id;
    } else if (knownProjects?.has(id) && projectContainers) {
      projectContainers[current].push(id);
    } else {
      containers[current].push(id);
    }
  }
  return { headingIds, containers, ...(projectContainers ? { projectContainers } : {}) };
}

/**
 * 用选中任务新建 Heading（⌥⇧⌘N）：新 Heading 插在首个选中任务所在分组之后
 * （选中任务在无 Heading 部分时成为第一个 Heading），选中任务按显示顺序归入。
 */
export function layoutWithHeadingFromTasks(
  layout: LayoutState,
  newHeadingId: string,
  taskIds: readonly string[],
): LayoutState {
  const moved = new Set(taskIds);
  const origin = findTaskContainer(layout, taskIds[0]) ?? UNGROUPED;
  const containers = Object.fromEntries(
    Object.entries(layout.containers).map(([id, ids]) => [id, ids.filter((t) => !moved.has(t))]),
  );
  containers[newHeadingId] = [...taskIds];
  const projectContainers = layout.projectContainers
    ? { ...layout.projectContainers, [newHeadingId]: [] }
    : undefined;
  const headingIds = layout.headingIds.filter((id) => id !== newHeadingId);
  const at = origin === UNGROUPED ? 0 : headingIds.indexOf(origin) + 1;
  headingIds.splice(at, 0, newHeadingId);
  return { headingIds, containers, ...(projectContainers ? { projectContainers } : {}) };
}

export function cloneLayout(layout: LayoutState): LayoutState {
  return {
    headingIds: [...layout.headingIds],
    containers: Object.fromEntries(
      Object.entries(layout.containers).map(([id, ids]) => [id, [...ids]]),
    ),
    ...(layout.projectContainers
      ? {
          projectContainers: Object.fromEntries(
            Object.entries(layout.projectContainers).map(([id, ids]) => [id, [...ids]]),
          ),
        }
      : {}),
  };
}

/** 本列表的拖拽源与落点（共享拖拽上下文里按 id 前缀认领，ADR 2026-10-07-single-app-level-dnd-context）。 */
export function isLayoutKey(key: string) {
  return (
    key.startsWith('task:') ||
    key.startsWith('project:') ||
    key.startsWith('container:') ||
    key.startsWith('heading:')
  );
}

/** 布局中任务的显示顺序：无 Heading 区，其后各 Heading 下的任务。 */
export function orderedTaskIds(layout: LayoutState): string[] {
  return [
    ...(layout.containers[UNGROUPED] ?? []),
    ...layout.headingIds.flatMap((id) => layout.containers[id] ?? []),
  ];
}

/** 从布局中去掉这些任务。 */
export function withoutTasks(layout: LayoutState, ids: ReadonlySet<string>): LayoutState {
  return {
    ...layout,
    containers: Object.fromEntries(
      Object.entries(layout.containers).map(([id, tasks]) => [
        id,
        tasks.filter((task) => !ids.has(task)),
      ]),
    ),
  };
}

/**
 * 多项拖拽松手：组内其余任务从原 Heading 取走，整组按原显示顺序落在被拖任务的
 * 位置（随它进入目标 Heading）。
 */
export function withDragGroup(
  layout: LayoutState,
  activeId: string,
  group: string[],
): LayoutState {
  const rest = withoutTasks(layout, new Set(group.filter((id) => id !== activeId)));
  const container = findTaskContainer(rest, activeId);
  if (!container) return layout;
  return {
    ...rest,
    containers: {
      ...rest.containers,
      [container]: expandDragGroup(rest.containers[container], activeId, group, (id) => id),
    },
  };
}

export function layoutsEqual(left: LayoutState, right: LayoutState) {
  if (left.headingIds.length !== right.headingIds.length) return false;
  if (left.headingIds.some((id, index) => id !== right.headingIds[index])) return false;
  const containersMatch = (
    a: Record<ContainerId, string[]> | undefined,
    b: Record<ContainerId, string[]> | undefined,
  ) => {
    if (a === undefined && b === undefined) return true;
    if (a === undefined || b === undefined) return false;
    const containerIds = Object.keys(a);
    if (containerIds.length !== Object.keys(b).length) return false;
    return containerIds.every((id) => {
      const leftIds = a[id];
      const rightIds = b[id];
      return (
        rightIds !== undefined &&
        leftIds.length === rightIds.length &&
        leftIds.every((item, index) => item === rightIds[index])
      );
    });
  };
  return (
    containersMatch(left.containers, right.containers) &&
    containersMatch(left.projectContainers, right.projectContainers)
  );
}

export function resolveTaskPlacement(
  layout: LayoutState,
  overKey: string,
  edge: TaskPlacementEdge,
): TaskPlacement | null {
  if (overKey.startsWith('task:')) {
    const overTask = overKey.slice('task:'.length);
    const target = findTaskContainer(layout, overTask);
    if (!target) return null;
    const overIndex = layout.containers[target].indexOf(overTask);
    if (overIndex < 0) return null;
    return {
      containerId: target,
      index: overIndex + (edge === 'after' ? 1 : 0),
    };
  }

  if (overKey.startsWith('project:')) {
    const overProject = overKey.slice('project:'.length);
    const target = findProjectContainer(layout, overProject);
    if (!target || !layout.containers[target]) return null;
    return { containerId: target, index: 0 };
  }

  if (overKey.startsWith('heading:')) {
    const target = overKey.slice('heading:'.length);
    if (!layout.containers[target]) return null;
    return { containerId: target, index: 0 };
  }

  if (overKey.startsWith('container:')) {
    const target = overKey.slice('container:'.length);
    const targetIds = layout.containers[target];
    if (!targetIds) return null;
    return { containerId: target, index: targetIds.length };
  }

  return null;
}

export function resolveProjectPlacement(
  layout: LayoutState,
  overKey: string,
  edge: TaskPlacementEdge,
): TaskPlacement | null {
  if (!layout.projectContainers) return null;
  if (overKey.startsWith('project:')) {
    const overProject = overKey.slice('project:'.length);
    const target = findProjectContainer(layout, overProject);
    if (!target) return null;
    const overIndex = layout.projectContainers[target].indexOf(overProject);
    if (overIndex < 0) return null;
    return {
      containerId: target,
      index: overIndex + (edge === 'after' ? 1 : 0),
    };
  }

  if (overKey.startsWith('heading:')) {
    const target = overKey.slice('heading:'.length);
    if (!layout.projectContainers[target]) return null;
    return { containerId: target, index: 0 };
  }

  if (overKey.startsWith('task:')) {
    const overTask = overKey.slice('task:'.length);
    const target = findTaskContainer(layout, overTask);
    if (!target) return null;
    const targetIds = layout.projectContainers[target];
    if (!targetIds) return null;
    return { containerId: target, index: targetIds.length };
  }

  if (overKey.startsWith('container:')) {
    const target = overKey.slice('container:'.length);
    const targetIds = layout.projectContainers[target];
    if (!targetIds) return null;
    return { containerId: target, index: targetIds.length };
  }

  return null;
}

export function moveProjectToPlacement(
  layout: LayoutState,
  activeProjectId: string,
  placement: TaskPlacement,
): LayoutState | null {
  if (!layout.projectContainers) return null;
  const source = findProjectContainer(layout, activeProjectId);
  const targetIds = layout.projectContainers[placement.containerId];
  if (!source || !targetIds) return null;

  const sourceIndex = layout.projectContainers[source].indexOf(activeProjectId);
  let insertionIndex = Math.max(0, Math.min(placement.index, targetIds.length));
  if (source === placement.containerId && sourceIndex < insertionIndex) {
    insertionIndex -= 1;
  }
  const maxIndexAfterRemoval =
    source === placement.containerId ? targetIds.length - 1 : targetIds.length;
  insertionIndex = Math.min(insertionIndex, maxIndexAfterRemoval);
  if (source === placement.containerId && sourceIndex === insertionIndex) return null;

  const projectContainers = Object.fromEntries(
    Object.entries(layout.projectContainers).map(([id, ids]) => [id, [...ids]]),
  );
  projectContainers[source].splice(sourceIndex, 1);
  projectContainers[placement.containerId].splice(insertionIndex, 0, activeProjectId);
  return { ...layout, projectContainers };
}

export function moveTaskToPlacement(
  layout: LayoutState,
  activeTaskId: string,
  placement: TaskPlacement,
): LayoutState | null {
  const source = findTaskContainer(layout, activeTaskId);
  const targetIds = layout.containers[placement.containerId];
  if (!source || !targetIds) return null;

  const sourceIndex = layout.containers[source].indexOf(activeTaskId);
  let insertionIndex = Math.max(0, Math.min(placement.index, targetIds.length));
  if (source === placement.containerId && sourceIndex < insertionIndex) {
    insertionIndex -= 1;
  }
  const maxIndexAfterRemoval =
    source === placement.containerId ? targetIds.length - 1 : targetIds.length;
  insertionIndex = Math.min(insertionIndex, maxIndexAfterRemoval);
  if (source === placement.containerId && sourceIndex === insertionIndex) return null;

  const containers = Object.fromEntries(
    Object.entries(layout.containers).map(([id, ids]) => [id, [...ids]]),
  );
  containers[source].splice(sourceIndex, 1);
  containers[placement.containerId].splice(insertionIndex, 0, activeTaskId);
  return { ...layout, containers };
}

/**
 * 拖拽预览 / 松手的落位：任务已在布局里则移动；尚不在（Magic Plus 草稿第一次
 * 进入列表）则插入到 placement。
 */
export function placeTask(
  layout: LayoutState,
  id: string,
  placement: TaskPlacement,
): LayoutState | null {
  if (findTaskContainer(layout, id)) return moveTaskToPlacement(layout, id, placement);
  const targetIds = layout.containers[placement.containerId];
  if (!targetIds) return null;
  const index = Math.max(0, Math.min(placement.index, targetIds.length));
  return {
    ...layout,
    containers: {
      ...layout.containers,
      [placement.containerId]: [...targetIds.slice(0, index), id, ...targetIds.slice(index)],
    },
  };
}

/**
 * 在任务 taskId 所在处新建 Heading（Magic Plus 拖到左边缘）：去掉该任务，
 * 所在组从它的位置切开，其后的任务归入紧跟该组之后的新 Heading（在无
 * Heading 部分则成为第一个 Heading）。taskId 不在布局里返回 null。
 */
export function splitAtTask(
  layout: LayoutState,
  newHeadingId: string,
  id: string,
): LayoutState | null {
  const container = findTaskContainer(layout, id);
  if (!container) return null;
  const ids = layout.containers[container];
  const index = ids.indexOf(id);
  const headingIds = [...layout.headingIds];
  headingIds.splice(container === UNGROUPED ? 0 : headingIds.indexOf(container) + 1, 0, newHeadingId);
  return {
    headingIds,
    containers: {
      ...layout.containers,
      [container]: ids.slice(0, index),
      [newHeadingId]: ids.slice(index + 1),
    },
    ...(layout.projectContainers
      ? { projectContainers: { ...layout.projectContainers, [newHeadingId]: [] } }
      : {}),
  };
}

/** 布局里的 Heading 改 id（草稿 Heading → 新建好的 Heading）。 */
export function renameHeading(layout: LayoutState, from: string, to: string): LayoutState {
  const { [from]: ids = [], ...containers } = layout.containers;
  let projectContainers = layout.projectContainers;
  if (projectContainers) {
    const { [from]: projectIds = [], ...restProjects } = projectContainers;
    projectContainers = { ...restProjects, [to]: projectIds };
  }
  return {
    headingIds: layout.headingIds.map((id) => (id === from ? to : id)),
    containers: { ...containers, [to]: ids },
    ...(projectContainers ? { projectContainers } : {}),
  };
}

export function applyLayoutDrag(
  layout: LayoutState,
  activeKey: string,
  overKey: string,
): LayoutState | null {
  if (activeKey === overKey) return null;

  if (activeKey.startsWith('heading:')) {
    const activeHeading = activeKey.slice('heading:'.length);
    let overHeading: string | undefined;
    if (overKey.startsWith('heading:')) {
      overHeading = overKey.slice('heading:'.length);
    } else if (overKey.startsWith('container:')) {
      const candidate = overKey.slice('container:'.length);
      if (candidate !== UNGROUPED) overHeading = candidate;
    } else if (overKey.startsWith('task:')) {
      const candidate = findTaskContainer(layout, overKey.slice('task:'.length));
      if (candidate && candidate !== UNGROUPED) overHeading = candidate;
    } else if (overKey.startsWith('project:')) {
      const candidate = findProjectContainer(layout, overKey.slice('project:'.length));
      if (candidate && candidate !== UNGROUPED) overHeading = candidate;
    }
    if (!overHeading) return null;
    const oldIndex = layout.headingIds.indexOf(activeHeading);
    const newIndex = layout.headingIds.indexOf(overHeading);
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return null;
    return {
      ...layout,
      headingIds: arrayMove(layout.headingIds, oldIndex, newIndex),
    };
  }

  if (activeKey.startsWith('project:')) {
    const activeProject = activeKey.slice('project:'.length);
    const placement = resolveProjectPlacement(layout, overKey, 'before');
    return placement ? moveProjectToPlacement(layout, activeProject, placement) : null;
  }

  if (!activeKey.startsWith('task:')) return null;
  const activeTask = activeKey.slice('task:'.length);
  const placement = resolveTaskPlacement(layout, overKey, 'before');
  return placement ? moveTaskToPlacement(layout, activeTask, placement) : null;
}

/**
 * 看板可见列顺序（ADR 2026-12-14-project-board-view）：
 * - 非过滤态：最左侧常驻「未分组」列，其后按顺序排列各未归档 Heading 列，避免清空未分组任务时整排看板跳动或无法拖回未分组。
 * - 过滤态（Tag 过滤）：仅显示有可见任务的列（未分组列无命中时与空 Heading 列一并隐藏）。
 */
export function visibleBoardColumns(layout: LayoutState, filtering: boolean): ContainerId[] {
  const ungroupedCount = (layout.containers[UNGROUPED] ?? []).length;
  const showUngrouped = filtering ? ungroupedCount > 0 : true;
  return showUngrouped ? [UNGROUPED, ...layout.headingIds] : [...layout.headingIds];
}

/**
 * 看板二维键盘导航：给定当前选中行 id 与方向，计算下一个目标 id。
 * - `up` / `down`：在当前列内上下移动（列头 Heading → 列内任务），到头不越界。
 * - `left` / `right`：跳到相邻非空列（含列头）中尽量相同行索引的条目。
 */
export function navigateBoardGrid(
  columns: readonly ContainerId[],
  layout: LayoutState,
  currentId: string | null,
  direction: 'up' | 'down' | 'left' | 'right',
): string | null {
  const colRows = columns.map((col) => {
    const tasks = layout.containers[col] ?? [];
    return col === UNGROUPED ? [...tasks] : [col, ...tasks];
  });
  const nonEmptyCols = colRows.filter((rows) => rows.length > 0);
  if (nonEmptyCols.length === 0) return null;

  if (!currentId) {
    return direction === 'up' || direction === 'left'
      ? nonEmptyCols[nonEmptyCols.length - 1][nonEmptyCols[nonEmptyCols.length - 1].length - 1]
      : nonEmptyCols[0][0];
  }

  let colIndex = -1;
  let rowIndex = -1;
  for (let c = 0; c < nonEmptyCols.length; c++) {
    const r = nonEmptyCols[c].indexOf(currentId);
    if (r >= 0) {
      colIndex = c;
      rowIndex = r;
      break;
    }
  }
  if (colIndex < 0) return nonEmptyCols[0][0];

  if (direction === 'up') {
    return nonEmptyCols[colIndex][Math.max(0, rowIndex - 1)];
  }
  if (direction === 'down') {
    const col = nonEmptyCols[colIndex];
    return col[Math.min(col.length - 1, rowIndex + 1)];
  }
  const delta = direction === 'right' ? 1 : -1;
  const nextColIndex = colIndex + delta;
  if (nextColIndex < 0 || nextColIndex >= nonEmptyCols.length) return currentId;
  const nextCol = nonEmptyCols[nextColIndex];
  return nextCol[Math.min(rowIndex, nextCol.length - 1)];
}

/**
 * 看板任务拖拽两阶段碰撞解析：
 * 1. 先仅按水平 X 坐标选中目标列（各列水平区间在任务跨列移动时完全不变，
 *    从根本上消除源列与目标列因空列/非空列高度变化引发的 2D 距离交替震荡死循环）；
 * 2. 再在目标列内仅按垂直 Y 坐标确定落点卡片与上下半区（before/after），
 *    空列或落在最后一张卡片下方时回落到该列尾，落在列头/首卡上方时落到列首。
 */
export function resolveBoardTaskCollision(
  layout: LayoutState,
  activeTaskId: string,
  point: { x: number; y: number },
  containerRects: ReadonlyMap<ContainerId, BoardRect>,
  taskRects: ReadonlyMap<string, BoardRect>,
): BoardTaskCollisionResult | null {
  let targetCol: ContainerId | null = null;
  let bestDx = Infinity;
  let bestCenterDx = Infinity;

  for (const [colId, rect] of containerRects) {
    if (rect.width <= 0) continue;
    const dx =
      point.x < rect.left ? rect.left - point.x : point.x > rect.right ? point.x - rect.right : 0;
    const centerDx = Math.abs(rect.left + rect.width / 2 - point.x);
    if (dx < bestDx || (dx === bestDx && centerDx < bestCenterDx)) {
      bestDx = dx;
      bestCenterDx = centerDx;
      targetCol = colId;
    }
  }
  if (!targetCol) return null;

  const colTaskIds = layout.containers[targetCol] ?? [];
  const measured: Array<{ id: string; rect: BoardRect }> = [];
  for (const id of colTaskIds) {
    const rect = taskRects.get(id);
    if (rect && rect.height > 0) {
      measured.push({ id, rect });
    }
  }

  if (measured.length === 0) {
    return { overKey: containerId(targetCol), edge: 'after' };
  }

  if (point.y < measured[0].rect.top) {
    return { overKey: taskId(measured[0].id), edge: 'before' };
  }

  for (let i = 0; i < measured.length; i++) {
    const { id, rect } = measured[i];
    if (point.y <= rect.bottom) {
      if (id === activeTaskId) {
        return { overKey: taskId(id), edge: 'before' };
      }
      const midY = rect.top + rect.height / 2;
      return { overKey: taskId(id), edge: point.y >= midY ? 'after' : 'before' };
    }
    const next = measured[i + 1];
    if (next && point.y < next.rect.top) {
      if (id === activeTaskId || next.id === activeTaskId) {
        return { overKey: taskId(activeTaskId), edge: 'before' };
      }
      return { overKey: taskId(id), edge: 'after' };
    }
  }

  const last = measured[measured.length - 1];
  if (last.id === activeTaskId) {
    return { overKey: taskId(activeTaskId), edge: 'after' };
  }
  return { overKey: containerId(targetCol), edge: 'after' };
}
