import dagre from '@dagrejs/dagre';
import {
  isDependencyActive,
  normalizeTaskGraphPosition,
  type TaskDependencyRef,
  type TaskGraphPosition,
  type TaskResponseDto,
} from '@taskora/shared';

export type GraphLayoutDirection = 'LR' | 'TB';

export const GRAPH_NODE_WIDTH = 300;
export const GRAPH_NODE_HEIGHT = 56;
export const GRAPH_EXTERNAL_WIDTH = 208;
export const GRAPH_EXTERNAL_HEIGHT = 56;

const GRAPH_RANK_SEP = 72;
const GRAPH_NODE_SEP = 28;
const GRAPH_ISOLATED_GAP_Y = 56;
const GRAPH_ISOLATED_GAP_X = 24;
const GRAPH_ISOLATED_ROW_GAP = 20;
const GRAPH_ISOLATED_COLS = 2;
const EXTERNAL_OFFSET_X = GRAPH_EXTERNAL_WIDTH + 68;
const EXTERNAL_OFFSET_Y = GRAPH_EXTERNAL_HEIGHT + 56;
const COLLISION_PAD = 18;

export const EXTERNAL_NODE_PREFIX = 'ext:';

export function externalNodeId(taskId: string): string {
  return `${EXTERNAL_NODE_PREFIX}${taskId}`;
}

export function isExternalNodeId(nodeId: string): boolean {
  return nodeId.startsWith(EXTERNAL_NODE_PREFIX);
}

export function taskIdFromExternalNodeId(nodeId: string): string {
  return nodeId.slice(EXTERNAL_NODE_PREFIX.length);
}

export interface ExternalBridgeNodeModel {
  id: string;
  taskId: string;
  ref: TaskDependencyRef;
  projectTitle: string | null;
  relation: 'upstream' | 'downstream' | 'both';
}

export interface GraphEdgeModel {
  id: string;
  source: string;
  target: string;
  sourceTaskId: string;
  targetTaskId: string;
  external: boolean;
}

export interface ProjectGraphModel {
  projectTasks: TaskResponseDto[];
  externalNodes: ExternalBridgeNodeModel[];
  edges: GraphEdgeModel[];
  connectedTaskIds: Set<string>;
  isolatedTaskIds: Set<string>;
}

export interface BuildProjectGraphOptions {
  visibleTaskIds?: ReadonlySet<string> | null;
  hiddenTaskIds?: ReadonlySet<string> | null;
  expandedId?: string | null;
  projectTitles?: ReadonlyMap<string, string>;
}

function compareTasksByPosition(a: TaskResponseDto, b: TaskResponseDto): number {
  const pa = a.position ?? '';
  const pb = b.position ?? '';
  if (pa !== pb) {
    if (!pa) return 1;
    if (!pb) return -1;
    return pa < pb ? -1 : 1;
  }
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 构建当前 Project 的依赖图模型：
 * - 包含未移入 Logbook 且通过筛选的任务（保留展开暂留 Expanded Linger）。
 * - 项目内任务之间按 blockedBy 构建可编辑依赖边。
 * - 直接相连（1-hop）且仍活跃未进 Trash 的跨项目上下游构造成只读外部桥接节点。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function buildProjectGraphModel(
  tasks: readonly TaskResponseDto[],
  options: BuildProjectGraphOptions = {},
): ProjectGraphModel {
  const { visibleTaskIds, hiddenTaskIds, expandedId, projectTitles } = options;

  const projectTasks = tasks
    .filter((task) => {
      if (task.trashedAt != null) return false;
      if (expandedId && task.id === expandedId) return true;
      if (visibleTaskIds && !visibleTaskIds.has(task.id)) return false;
      if (hiddenTaskIds && hiddenTaskIds.has(task.id)) return false;
      return true;
    })
    .sort(compareTasksByPosition);

  const inProjectIds = new Set(projectTasks.map((task) => task.id));
  const externalMap = new Map<string, ExternalBridgeNodeModel>();
  const edgeMap = new Map<string, GraphEdgeModel>();
  const connectedTaskIds = new Set<string>();

  const registerExternal = (ref: TaskDependencyRef, side: 'upstream' | 'downstream') => {
    const id = externalNodeId(ref.id);
    const existing = externalMap.get(id);
    if (existing) {
      if (existing.relation !== side) existing.relation = 'both';
      return id;
    }
    externalMap.set(id, {
      id,
      taskId: ref.id,
      ref,
      projectTitle: ref.projectId ? (projectTitles?.get(ref.projectId) ?? null) : null,
      relation: side,
    });
    return id;
  };

  const addEdge = (
    source: string,
    target: string,
    sourceTaskId: string,
    targetTaskId: string,
    external: boolean,
  ) => {
    const id = `${source}->${target}`;
    if (edgeMap.has(id)) return;
    edgeMap.set(id, { id, source, target, sourceTaskId, targetTaskId, external });
  };

  for (const task of projectTasks) {
    // 优先使用已水合的 blockedBy；若单测或简化数据只填了 blockedByIds，回退到项目内 id。
    const hydratedPreds = task.blockedBy ?? [];
    const seenPredIds = new Set<string>();

    for (const pred of hydratedPreds) {
      seenPredIds.add(pred.id);
      if (inProjectIds.has(pred.id)) {
        addEdge(pred.id, task.id, pred.id, task.id, false);
        connectedTaskIds.add(pred.id);
        connectedTaskIds.add(task.id);
      } else if (pred.projectId !== task.projectId && isDependencyActive(pred)) {
        const extId = registerExternal(pred, 'upstream');
        addEdge(extId, task.id, pred.id, task.id, true);
        connectedTaskIds.add(task.id);
      }
    }

    for (const predId of task.blockedByIds ?? []) {
      if (seenPredIds.has(predId)) continue;
      if (inProjectIds.has(predId)) {
        addEdge(predId, task.id, predId, task.id, false);
        connectedTaskIds.add(predId);
        connectedTaskIds.add(task.id);
      }
    }

    for (const succ of task.blocks ?? []) {
      if (inProjectIds.has(succ.id)) continue;
      if (succ.projectId !== task.projectId && isDependencyActive(succ)) {
        const extId = registerExternal(succ, 'downstream');
        addEdge(task.id, extId, task.id, succ.id, true);
        connectedTaskIds.add(task.id);
      }
    }
  }

  const isolatedTaskIds = new Set<string>();
  for (const task of projectTasks) {
    if (!connectedTaskIds.has(task.id)) {
      isolatedTaskIds.add(task.id);
    }
  }

  const externalNodes = [...externalMap.values()].sort((a, b) =>
    a.ref.title.localeCompare(b.ref.title) || (a.id < b.id ? -1 : 1),
  );

  return {
    projectTasks,
    externalNodes,
    edges: [...edgeMap.values()],
    connectedTaskIds,
    isolatedTaskIds,
  };
}

function roundPos(x: number, y: number): TaskGraphPosition {
  return { x: Math.round(x) || 0, y: Math.round(y) || 0 };
}

/**
 * 使用 @dagrejs/dagre 计算确定性自动排布坐标：
 * - 有依赖连线的任务与外部桥接节点按 LR / TB 拓扑分层排布；
 * - 无依赖的孤立任务按 Position 整齐排在主依赖图下方独立区；
 * - 整体平移使左上角对齐原点附近。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function computeAutoLayoutPositions(
  model: ProjectGraphModel,
  direction: GraphLayoutDirection = 'LR',
): Map<string, TaskGraphPosition> {
  const positions = new Map<string, TaskGraphPosition>();

  const connectedTasks = model.projectTasks.filter((task) => model.connectedTaskIds.has(task.id));
  const isolatedTasks = model.projectTasks.filter((task) => model.isolatedTaskIds.has(task.id));

  let maxConnectedBottom = 0;
  let minConnectedX = 0;

  if (connectedTasks.length > 0) {
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({
      rankdir: direction,
      ranksep: GRAPH_RANK_SEP,
      nodesep: GRAPH_NODE_SEP,
      marginx: 24,
      marginy: 24,
    });

    for (const task of connectedTasks) {
      graph.setNode(task.id, { width: GRAPH_NODE_WIDTH, height: GRAPH_NODE_HEIGHT });
    }
    for (const ext of model.externalNodes) {
      graph.setNode(ext.id, { width: GRAPH_EXTERNAL_WIDTH, height: GRAPH_EXTERNAL_HEIGHT });
    }
    for (const edge of model.edges) {
      if (graph.hasNode(edge.source) && graph.hasNode(edge.target)) {
        graph.setEdge(edge.source, edge.target);
      }
    }

    dagre.layout(graph);

    let minX = Infinity;
    let minY = Infinity;
    const raw = new Map<string, TaskGraphPosition>();

    for (const task of connectedTasks) {
      const n = graph.node(task.id);
      if (!n) continue;
      const pos = roundPos(n.x - GRAPH_NODE_WIDTH / 2, n.y - GRAPH_NODE_HEIGHT / 2);
      raw.set(task.id, pos);
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
    }
    for (const ext of model.externalNodes) {
      const n = graph.node(ext.id);
      if (!n) continue;
      const pos = roundPos(n.x - GRAPH_EXTERNAL_WIDTH / 2, n.y - GRAPH_EXTERNAL_HEIGHT / 2);
      raw.set(ext.id, pos);
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
    }

    const offsetX = Number.isFinite(minX) ? minX : 0;
    const offsetY = Number.isFinite(minY) ? minY : 0;

    for (const [id, pos] of raw) {
      const normalized = roundPos(pos.x - offsetX, pos.y - offsetY);
      positions.set(id, normalized);
      const height = isExternalNodeId(id) ? GRAPH_EXTERNAL_HEIGHT : GRAPH_NODE_HEIGHT;
      const bottom = normalized.y + height;
      if (bottom > maxConnectedBottom) maxConnectedBottom = bottom;
    }
    minConnectedX = 0;
  }

  // 孤立任务区：紧跟主依赖图下方，按 Position 顺序网格排布。
  const startY = connectedTasks.length > 0 ? maxConnectedBottom + GRAPH_ISOLATED_GAP_Y : 0;
  for (let i = 0; i < isolatedTasks.length; i++) {
    const col = i % GRAPH_ISOLATED_COLS;
    const row = Math.floor(i / GRAPH_ISOLATED_COLS);
    const x = minConnectedX + col * (GRAPH_NODE_WIDTH + GRAPH_ISOLATED_GAP_X);
    const y = startY + row * (GRAPH_NODE_HEIGHT + GRAPH_ISOLATED_ROW_GAP);
    positions.set(isolatedTasks[i].id, roundPos(x, y));
  }

  return positions;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function boxesOverlap(a: Box, b: Box, pad = COLLISION_PAD): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  );
}

function findNonOverlappingPosition(
  preferred: TaskGraphPosition,
  width: number,
  height: number,
  occupied: readonly Box[],
  stepY = height + GRAPH_ISOLATED_ROW_GAP,
): TaskGraphPosition {
  let candidate = roundPos(preferred.x, preferred.y);
  for (let attempt = 0; attempt < 40; attempt++) {
    const box: Box = { x: candidate.x, y: candidate.y, width, height };
    if (!occupied.some((other) => boxesOverlap(box, other))) {
      return candidate;
    }
    candidate = roundPos(candidate.x, candidate.y + stepY);
  }
  return candidate;
}

/**
 * 解析当前画布展示坐标：
 * - 已有同步 graphPosition 的项目内任务原样保留；
 * - 尚无同步坐标但本会话已锚定（pinnedPositions）的任务保持原位，避免连线/完成/局部写入时整图跳位；
 * - 若所有项目内任务既无持久化坐标也无会话锚定坐标，则整体用 Dagre 计算首次默认布局；
 * - 仅对真正新加入画布、既无持久化又无会话锚定的任务增量找空位，不打乱已摆好的节点；
 * - unpositionedTaskIds 始终反映「尚未落盘（graphPosition == null）」的任务集合，供画布交互顺带固化；
 * - 外部跨项目桥接节点始终按其相连项目内节点贴边自动计算，不持久化。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function resolveGraphNodePositions(
  model: ProjectGraphModel,
  direction: GraphLayoutDirection = 'LR',
  pinnedPositions?: ReadonlyMap<string, TaskGraphPosition>,
): { positions: Map<string, TaskGraphPosition>; unpositionedTaskIds: string[] } {
  const anchored = new Map<string, TaskGraphPosition>();
  const unpositionedTaskIds: string[] = [];
  const needPlacementIds: string[] = [];

  for (const task of model.projectTasks) {
    const norm = normalizeTaskGraphPosition(task.graphPosition);
    if (norm) {
      anchored.set(task.id, norm);
      continue;
    }
    unpositionedTaskIds.push(task.id);
    const pinned = pinnedPositions
      ? normalizeTaskGraphPosition(pinnedPositions.get(task.id))
      : null;
    if (pinned) {
      anchored.set(task.id, pinned);
    } else {
      needPlacementIds.push(task.id);
    }
  }

  // 全项目尚无任何持久化或会话已锚定坐标：直接输出干净的 Dagre 自动布局。
  if (anchored.size === 0) {
    return {
      positions: computeAutoLayoutPositions(model, direction),
      unpositionedTaskIds,
    };
  }

  const positions = new Map<string, TaskGraphPosition>(anchored);
  const occupied: Box[] = [...anchored.values()].map((pos) => ({
    x: pos.x,
    y: pos.y,
    width: GRAPH_NODE_WIDTH,
    height: GRAPH_NODE_HEIGHT,
  }));

  let maxBottom = 0;
  let minX = Infinity;
  for (const box of occupied) {
    if (box.y + box.height > maxBottom) maxBottom = box.y + box.height;
    if (box.x < minX) minX = box.x;
  }
  if (!Number.isFinite(minX)) minX = 0;

  // 仅为既无同步坐标也未在本会话锚定过的新增/移入任务寻找不重叠落位。
  let fallbackIndex = 0;
  for (const taskId of needPlacementIds) {
    const predPositions: TaskGraphPosition[] = [];
    const succPositions: TaskGraphPosition[] = [];
    for (const edge of model.edges) {
      if (edge.external) continue;
      if (edge.target === taskId) {
        const p = positions.get(edge.source);
        if (p) predPositions.push(p);
      } else if (edge.source === taskId) {
        const p = positions.get(edge.target);
        if (p) succPositions.push(p);
      }
    }

    let preferred: TaskGraphPosition;
    if (predPositions.length > 0) {
      const avgX = predPositions.reduce((sum, p) => sum + p.x, 0) / predPositions.length;
      const avgY = predPositions.reduce((sum, p) => sum + p.y, 0) / predPositions.length;
      preferred =
        direction === 'LR'
          ? { x: avgX + GRAPH_NODE_WIDTH + GRAPH_RANK_SEP, y: avgY }
          : { x: avgX, y: avgY + GRAPH_NODE_HEIGHT + GRAPH_RANK_SEP };
    } else if (succPositions.length > 0) {
      const avgX = succPositions.reduce((sum, p) => sum + p.x, 0) / succPositions.length;
      const avgY = succPositions.reduce((sum, p) => sum + p.y, 0) / succPositions.length;
      preferred =
        direction === 'LR'
          ? { x: avgX - (GRAPH_NODE_WIDTH + GRAPH_RANK_SEP), y: avgY }
          : { x: avgX, y: avgY - (GRAPH_NODE_HEIGHT + GRAPH_RANK_SEP) };
    } else {
      const col = fallbackIndex % GRAPH_ISOLATED_COLS;
      const row = Math.floor(fallbackIndex / GRAPH_ISOLATED_COLS);
      fallbackIndex += 1;
      preferred = {
        x: minX + col * (GRAPH_NODE_WIDTH + GRAPH_ISOLATED_GAP_X),
        y: maxBottom + GRAPH_ISOLATED_GAP_Y + row * (GRAPH_NODE_HEIGHT + GRAPH_ISOLATED_ROW_GAP),
      };
    }

    const placed = findNonOverlappingPosition(
      preferred,
      GRAPH_NODE_WIDTH,
      GRAPH_NODE_HEIGHT,
      occupied,
    );
    positions.set(taskId, placed);
    occupied.push({
      x: placed.x,
      y: placed.y,
      width: GRAPH_NODE_WIDTH,
      height: GRAPH_NODE_HEIGHT,
    });
  }

  // 外部跨项目桥接节点贴边放置在其相连项目内节点旁。
  for (const ext of model.externalNodes) {
    const neighborPositions: TaskGraphPosition[] = [];
    for (const edge of model.edges) {
      if (edge.source === ext.id) {
        const p = positions.get(edge.target);
        if (p) neighborPositions.push(p);
      } else if (edge.target === ext.id) {
        const p = positions.get(edge.source);
        if (p) neighborPositions.push(p);
      }
    }

    const avgX =
      neighborPositions.length > 0
        ? neighborPositions.reduce((s, p) => s + p.x, 0) / neighborPositions.length
        : minX;
    const avgY =
      neighborPositions.length > 0
        ? neighborPositions.reduce((s, p) => s + p.y, 0) / neighborPositions.length
        : 0;

    const preferred =
      direction === 'LR'
        ? ext.relation === 'downstream'
          ? { x: avgX + GRAPH_NODE_WIDTH + 68, y: avgY }
          : { x: avgX - EXTERNAL_OFFSET_X, y: avgY }
        : ext.relation === 'downstream'
          ? { x: avgX, y: avgY + GRAPH_NODE_HEIGHT + 56 }
          : { x: avgX, y: avgY - EXTERNAL_OFFSET_Y };

    const placed = findNonOverlappingPosition(
      preferred,
      GRAPH_EXTERNAL_WIDTH,
      GRAPH_EXTERNAL_HEIGHT,
      occupied,
      GRAPH_EXTERNAL_HEIGHT + 18,
    );
    positions.set(ext.id, placed);
    occupied.push({
      x: placed.x,
      y: placed.y,
      width: GRAPH_EXTERNAL_WIDTH,
      height: GRAPH_EXTERNAL_HEIGHT,
    });
  }

  return { positions, unpositionedTaskIds };
}

/**
 * 从聚焦节点出发遍历完整上下游依赖链（含环防护），用于高亮关联链路并柔化无关节点/边。
 */
export function computeChainHighlight(
  focusNodeId: string | null,
  edges: readonly GraphEdgeModel[],
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!focusNodeId) return { nodeIds, edgeIds };

  const incoming = new Map<string, GraphEdgeModel[]>();
  const outgoing = new Map<string, GraphEdgeModel[]>();
  for (const edge of edges) {
    const inc = incoming.get(edge.target) ?? [];
    inc.push(edge);
    incoming.set(edge.target, inc);

    const out = outgoing.get(edge.source) ?? [];
    out.push(edge);
    outgoing.set(edge.source, out);
  }

  nodeIds.add(focusNodeId);

  // 向上游遍历（所有前置）
  const upQueue = [focusNodeId];
  const upVisited = new Set([focusNodeId]);
  while (upQueue.length > 0) {
    const curr = upQueue.pop()!;
    for (const edge of incoming.get(curr) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.source);
      if (!upVisited.has(edge.source)) {
        upVisited.add(edge.source);
        upQueue.push(edge.source);
      }
    }
  }

  // 向下游遍历（所有后续）
  const downQueue = [focusNodeId];
  const downVisited = new Set([focusNodeId]);
  while (downQueue.length > 0) {
    const curr = downQueue.pop()!;
    for (const edge of outgoing.get(curr) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.target);
      if (!downVisited.has(edge.target)) {
        downVisited.add(edge.target);
        downQueue.push(edge.target);
      }
    }
  }

  return { nodeIds, edgeIds };
}

/**
 * 在画布中新建后续任务时，为新节点建议紧邻前置节点的无重叠坐标。
 */
export function suggestSuccessorPosition(
  sourcePosition: TaskGraphPosition,
  existingPositions: readonly TaskGraphPosition[],
  direction: GraphLayoutDirection = 'LR',
): TaskGraphPosition {
  const occupied: Box[] = existingPositions.map((pos) => ({
    x: pos.x,
    y: pos.y,
    width: GRAPH_NODE_WIDTH,
    height: GRAPH_NODE_HEIGHT,
  }));
  const preferred =
    direction === 'LR'
      ? { x: sourcePosition.x + GRAPH_NODE_WIDTH + GRAPH_RANK_SEP, y: sourcePosition.y }
      : { x: sourcePosition.x, y: sourcePosition.y + GRAPH_NODE_HEIGHT + GRAPH_RANK_SEP };
  return findNonOverlappingPosition(preferred, GRAPH_NODE_WIDTH, GRAPH_NODE_HEIGHT, occupied);
}
