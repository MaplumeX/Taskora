import '@xyflow/react/dist/style.css';

import * as React from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  useViewport,
  type Connection,
  type Edge,
  type EdgeTypes,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
} from '@xyflow/react';
import {
  ArrowDownUp,
  ArrowLeftRight,
  GitBranch,
  Minus,
  Plus,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  blockedByCreatesCycle,
  isTaskBlocked,
  normalizeTaskGraphPosition,
  TaskStatus,
  type ProjectHeadingResponseDto,
  type TaskGraphPosition,
  type TaskResponseDto,
} from '@taskora/shared';
import {
  useCompleteTask,
  useCreateSuccessorTask,
  useCreateTask,
  useProjectsQuery,
  useRevealTask,
  useSelectionStore,
  useTasksQuery,
  useUiInteractionStore,
  useUncancelTask,
  useUncompleteTask,
  useUpdateTask,
  useUpdateTaskGraphPositions,
} from '@taskora/api';

import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import { useIsDesktop } from '../../lib/use-media-query';
import {
  buildProjectGraphModel,
  computeAutoLayoutPositions,
  computeChainHighlight,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  isExternalNodeId,
  resolveGraphNodePositions,
  suggestSuccessorPosition,
  type GraphLayoutDirection,
} from './graphLayout';
import {
  ExternalBridgeGraphNode,
  TaskGraphNode,
  type ExternalBridgeFlowNode,
  type TaskGraphFlowNode,
} from './ProjectGraphNode';
import { ProjectGraphEdge, type DependencyGraphFlowEdge } from './ProjectGraphEdge';

export interface ProjectGraphLayoutProps {
  projectId: string;
  tasks: TaskResponseDto[];
  headings: ProjectHeadingResponseDto[];
  visibleTaskIds?: ReadonlySet<string> | null;
  filteredEmptyHint?: string | null;
  hiddenTaskIds?: ReadonlySet<string> | null;
}

type GraphFlowNode = TaskGraphFlowNode | ExternalBridgeFlowNode;

const NODE_TYPES: NodeTypes = {
  taskNode: TaskGraphNode,
  externalNode: ExternalBridgeGraphNode,
};

const EDGE_TYPES: EdgeTypes = {
  dependencyEdge: ProjectGraphEdge,
};

const GRAPH_FIT_VIEW_PADDING = 0.22;
const COLLAPSE_Z_INDEX_MS = 230;
const GRAPH_DIRECTION_STORAGE_KEY = 'taskora.graph.directions';

function readStoredGraphDirection(projectId: string): GraphLayoutDirection | null {
  try {
    const raw = globalThis.localStorage?.getItem(GRAPH_DIRECTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const value = parsed?.[projectId];
    return value === 'LR' || value === 'TB' ? value : null;
  } catch {
    return null;
  }
}

function writeStoredGraphDirection(projectId: string, direction: GraphLayoutDirection): void {
  try {
    const raw = globalThis.localStorage?.getItem(GRAPH_DIRECTION_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, GraphLayoutDirection>) : {};
    parsed[projectId] = direction;
    globalThis.localStorage?.setItem(GRAPH_DIRECTION_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // localStorage 不可用时静默回退内存态
  }
}

/** 本机尚无记忆时，按已持久化的有向边跨度推断默认整理方向（LR / TB）。 */
function inferGraphDirection(tasks: readonly TaskResponseDto[]): GraphLayoutDirection | null {
  const posById = new Map<string, TaskGraphPosition>();
  for (const task of tasks) {
    const pos = normalizeTaskGraphPosition(task.graphPosition);
    if (pos) posById.set(task.id, pos);
  }
  if (posById.size < 2) return null;
  let sumDx = 0;
  let sumDy = 0;
  let count = 0;
  for (const task of tasks) {
    const targetPos = posById.get(task.id);
    if (!targetPos) continue;
    for (const predId of task.blockedByIds ?? []) {
      const sourcePos = posById.get(predId);
      if (!sourcePos) continue;
      sumDx += Math.abs(targetPos.x - sourcePos.x);
      sumDy += Math.abs(targetPos.y - sourcePos.y);
      count += 1;
    }
  }
  if (count === 0) return null;
  return sumDy > sumDx ? 'TB' : 'LR';
}

function samePositionMap(
  a: ReadonlyMap<string, TaskGraphPosition>,
  b: ReadonlyMap<string, TaskGraphPosition>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [id, posA] of a) {
    const posB = b.get(id);
    if (!posB || posA.x !== posB.x || posA.y !== posB.y) return false;
  }
  return true;
}

/**
 * Project 依赖图画布工作台（@xyflow/react + @dagrejs/dagre）：
 * - 自由拖拽节点并同步 Task.graphPosition（字段级 LWW）；
 * - 支持一键 LR / TB 自动整理（单步 Undo）；
 * - 桌面拖拽端口拉线建依赖（实时 blockedByCreatesCycle 防环）、选中边点击 × 或 Delete 断连；
 * - 展开编辑以独立高图层浮层呈现在节点上方，不推动周边节点或连线；
 * - 移动端支持单指平移、双指缩放与点击浮层编辑。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export function ProjectGraphLayout(props: ProjectGraphLayoutProps) {
  return (
    <ReactFlowProvider>
      <ProjectGraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function ProjectGraphCanvasInner({
  projectId,
  tasks,
  headings,
  visibleTaskIds,
  filteredEmptyHint,
  hiddenTaskIds,
}: ProjectGraphLayoutProps) {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const reactFlow = useReactFlow<GraphFlowNode, DependencyGraphFlowEdge>();
  const updateNodeInternals = useUpdateNodeInternals();
  const viewport = useViewport();

  const { data: projects = [] } = useProjectsQuery();
  const { data: activeTasksAll = [] } = useTasksQuery({ completed: false });

  const createTask = useCreateTask();
  const createSuccessor = useCreateSuccessorTask();
  const updateTask = useUpdateTask();
  const updateGraphPositions = useUpdateTaskGraphPositions();
  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const uncancelTask = useUncancelTask();
  const revealTask = useRevealTask();

  const expandedId = useUiInteractionStore((s) => s.expandedId);
  const revealId = useUiInteractionStore((s) => s.revealId);
  const setExpandedId = useUiInteractionStore((s) => s.setExpandedId);

  const [direction, setDirection] = React.useState<GraphLayoutDirection>(
    () => readStoredGraphDirection(projectId) ?? inferGraphDirection(tasks) ?? 'LR',
  );
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = React.useState<string | null>(null);
  const [dragOverrides, setDragOverrides] = React.useState<Record<string, TaskGraphPosition>>({});
  const [collapsingId, setCollapsingId] = React.useState<string | null>(null);
  const [prevExpandedId, setPrevExpandedId] = React.useState<string | null>(expandedId);
  if (expandedId !== prevExpandedId) {
    setPrevExpandedId(expandedId);
    if (prevExpandedId && prevExpandedId !== expandedId) {
      setCollapsingId(prevExpandedId);
    } else if (expandedId && collapsingId === expandedId) {
      setCollapsingId(null);
    }
  }
  React.useEffect(() => {
    if (!collapsingId) return;
    const timer = window.setTimeout(() => setCollapsingId(null), COLLAPSE_Z_INDEX_MS);
    return () => window.clearTimeout(timer);
  }, [collapsingId]);
  const batchLayoutPendingCountRef = React.useRef(0);
  const pinnedRef = React.useRef<{
    projectId: string;
    positions: Map<string, TaskGraphPosition>;
  }>({
    projectId,
    positions: new Map(),
  });
  const fitViewRafRef = React.useRef<number | null>(null);
  const prevDirectionRef = React.useRef<GraphLayoutDirection>(direction);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = React.useState({ width: 0, height: 0 });
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 项目切换时恢复该项目的整理方向记忆，并清理临时交互态避免跨项目残留。
  const prevProjectIdRef = React.useRef(projectId);
  React.useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      setDirection(readStoredGraphDirection(projectId) ?? inferGraphDirection(tasks) ?? 'LR');
    }
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setDragOverrides({});
    batchLayoutPendingCountRef.current = 0;
  }, [projectId]);

  React.useEffect(
    () => () => {
      if (fitViewRafRef.current != null) {
        cancelAnimationFrame(fitViewRafRef.current);
      }
    },
    [],
  );

  const projectTitles = React.useMemo(
    () => new Map(projects.map((project) => [project.id, project.title])),
    [projects],
  );
  const headingTitles = React.useMemo(
    () => new Map(headings.map((heading) => [heading.id, heading.title])),
    [headings],
  );

  const graphModel = React.useMemo(
    () =>
      buildProjectGraphModel(tasks, {
        visibleTaskIds,
        hiddenTaskIds,
        expandedId,
        projectTitles,
      }),
    [tasks, visibleTaskIds, hiddenTaskIds, expandedId, projectTitles],
  );

  const taskById = React.useMemo(
    () => new Map(graphModel.projectTasks.map((task) => [task.id, task])),
    [graphModel.projectTasks],
  );

  const activePinnedPositions =
    pinnedRef.current.projectId === projectId ? pinnedRef.current.positions : undefined;

  const resolved = React.useMemo(
    () => resolveGraphNodePositions(graphModel, direction, activePinnedPositions),
    [graphModel, direction, activePinnedPositions],
  );

  // 将尚未落盘（graphPosition == null）但已展示在画布上的任务坐标锚定在本会话内存里，
  // 避免连线、完成、展开编辑或远端同步触发整图重排或 0 → 1 切分支跳位。
  React.useEffect(() => {
    const next = new Map<string, TaskGraphPosition>();
    for (const id of resolved.unpositionedTaskIds) {
      const pos = resolved.positions.get(id);
      if (pos) next.set(id, pos);
    }
    if (
      pinnedRef.current.projectId === projectId &&
      samePositionMap(pinnedRef.current.positions, next)
    ) {
      return;
    }
    pinnedRef.current = { projectId, positions: next };
  }, [projectId, resolved]);

  // 当服务端/本地副本最新坐标追上拖动覆盖值时清除临时覆盖；
  // 批量自动整理/坐标固化落盘期间暂不清理，防止 REST+SSE 中途部分回包导致节点回弹。
  React.useEffect(() => {
    if (batchLayoutPendingCountRef.current > 0) return;
    setDragOverrides((prev) => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      let changed = false;
      const next: Record<string, TaskGraphPosition> = {};
      for (const [id, pos] of entries) {
        const persisted = taskById.get(id)?.graphPosition;
        if (persisted && persisted.x === pos.x && persisted.y === pos.y) {
          changed = true;
        } else {
          next[id] = pos;
        }
      }
      return changed ? next : prev;
    });
  }, [taskById]);

  const effectivePositions = React.useMemo(() => {
    const map = new Map<string, TaskGraphPosition>(resolved.positions);
    for (const [id, pos] of Object.entries(dragOverrides)) {
      map.set(id, pos);
    }
    return map;
  }, [resolved.positions, dragOverrides]);

  const focusNodeId = expandedId && taskById.has(expandedId) ? expandedId : selectedNodeId;
  const highlight = React.useMemo(
    () => computeChainHighlight(focusNodeId, graphModel.edges),
    [focusNodeId, graphModel.edges],
  );
  const hasFocusHighlight = Boolean(focusNodeId && highlight.nodeIds.size > 0);

  // 全量邻接探针用于拖拽连线时的实时防环校验。
  const blockedByProbe = React.useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of activeTasksAll) {
      map.set(item.id, item.blockedByIds ?? []);
    }
    for (const item of tasks) {
      map.set(item.id, item.blockedByIds ?? []);
    }
    return (id: string) => map.get(id);
  }, [activeTasksAll, tasks]);

  const handleToggleComplete = React.useCallback(
    (task: TaskResponseDto) => {
      if (task.status === TaskStatus.COMPLETED) {
        uncompleteTask.mutate(task.id, {
          onError: () => toast.error(t('common:saveFailed')),
        });
        return;
      }
      if (task.status === TaskStatus.CANCELLED) {
        uncancelTask.mutate(task.id, {
          onError: () => toast.error(t('common:saveFailed')),
        });
        return;
      }
      if (isTaskBlocked(task)) return;
      completeTask.mutate(task.id, {
        onError: () => toast.error(t('common:saveFailed')),
      });
    },
    [completeTask, uncompleteTask, uncancelTask, t],
  );

  const handleOpenEditor = React.useCallback(
    (taskId: string) => {
      setSelectedNodeId(taskId);
      setSelectedEdgeId(null);
      setExpandedId(taskId);
    },
    [setExpandedId],
  );

  const handleCloseEditor = React.useCallback(() => {
    setExpandedId(null);
  }, [setExpandedId]);

  const collectUnpositionedPatches = React.useCallback(
    (excludeTaskId?: string): Array<{ id: string; graphPosition: TaskGraphPosition }> => {
      const patches: Array<{ id: string; graphPosition: TaskGraphPosition }> = [];
      for (const id of resolved.unpositionedTaskIds) {
        if (id === excludeTaskId) continue;
        const pos = normalizeTaskGraphPosition(effectivePositions.get(id));
        if (pos) patches.push({ id, graphPosition: pos });
      }
      return patches;
    },
    [resolved.unpositionedTaskIds, effectivePositions],
  );

  const commitBatchGraphPositions = React.useCallback(
    (
      patches: ReadonlyArray<{ id: string; graphPosition: TaskGraphPosition }>,
      options?: { silentError?: boolean },
    ) => {
      if (patches.length === 0) return;
      const overrides: Record<string, TaskGraphPosition> = {};
      for (const patch of patches) overrides[patch.id] = patch.graphPosition;
      batchLayoutPendingCountRef.current += 1;
      setDragOverrides((prev) => ({ ...prev, ...overrides }));

      updateGraphPositions.mutate(patches, {
        onError: () => {
          if (!options?.silentError) {
            toast.error(t('common:saveFailed'));
          }
        },
        onSettled: () => {
          batchLayoutPendingCountRef.current = Math.max(0, batchLayoutPendingCountRef.current - 1);
          setDragOverrides((prev) => {
            const next = { ...prev };
            let changed = false;
            for (const patch of patches) {
              const curr = next[patch.id];
              if (curr && curr.x === patch.graphPosition.x && curr.y === patch.graphPosition.y) {
                delete next[patch.id];
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        },
      });
    },
    [updateGraphPositions, t],
  );

  const handleCreateSuccessor = React.useCallback(
    (source: TaskResponseDto) => {
      const sourcePos = effectivePositions.get(source.id) ?? { x: 0, y: 0 };
      const occupied = [...effectivePositions.values()];
      const nextPos = suggestSuccessorPosition(sourcePos, occupied, direction);
      const freezePatches = collectUnpositionedPatches();
      if (freezePatches.length > 0) {
        commitBatchGraphPositions(freezePatches, { silentError: true });
      }
      createSuccessor.mutate(
        {
          source,
          title: '',
          graphPosition: nextPos,
        },
        {
          onSuccess: (created) => {
            setSelectedNodeId(created.id);
            useSelectionStore.getState().setSelection([created.id]);
            setExpandedId(created.id);
          },
          onError: () => toast.error(t('common:createFailed')),
        },
      );
    },
    [
      effectivePositions,
      direction,
      collectUnpositionedPatches,
      commitBatchGraphPositions,
      createSuccessor,
      t,
      setExpandedId,
    ],
  );

  const createTaskAtFlowPosition = React.useCallback(
    (flowCenter: { x: number; y: number }) => {
      const occupied = [...effectivePositions.values()];
      const preferred = normalizeTaskGraphPosition({
        x: flowCenter.x - GRAPH_NODE_WIDTH / 2,
        y: flowCenter.y - GRAPH_NODE_HEIGHT / 2,
      }) ?? { x: 0, y: 0 };

      const placed = occupied.some(
        (p) =>
          Math.abs(p.x - preferred.x) < GRAPH_NODE_WIDTH &&
          Math.abs(p.y - preferred.y) < GRAPH_NODE_HEIGHT,
      )
        ? suggestSuccessorPosition(preferred, occupied, direction)
        : preferred;

      const freezePatches = collectUnpositionedPatches();
      if (freezePatches.length > 0) {
        commitBatchGraphPositions(freezePatches, { silentError: true });
      }

      const id = crypto.randomUUID();
      setSelectedNodeId(id);
      useSelectionStore.getState().setSelection([id]);
      setExpandedId(id);
      createTask.mutate(
        {
          id,
          title: '',
          projectId,
          graphPosition: placed,
        },
        {
          onSuccess: (created) => {
            if (created.id !== id) {
              setSelectedNodeId(created.id);
              useSelectionStore.getState().setSelection([created.id]);
              setExpandedId(created.id);
            }
          },
          onError: () => {
            setSelectedNodeId((prev) => (prev === id ? null : prev));
            toast.error(t('common:createFailed'));
          },
        },
      );
    },
    [
      effectivePositions,
      direction,
      collectUnpositionedPatches,
      commitBatchGraphPositions,
      createTask,
      projectId,
      t,
      setExpandedId,
    ],
  );

  const handleCreateTask = React.useCallback(() => {
    const center =
      containerSize.width > 0 && containerSize.height > 0
        ? reactFlow.screenToFlowPosition({
            x: (containerRef.current?.getBoundingClientRect().left ?? 0) + containerSize.width / 2,
            y: (containerRef.current?.getBoundingClientRect().top ?? 0) + containerSize.height / 2,
          })
        : { x: 40, y: 40 };
    createTaskAtFlowPosition(center);
  }, [containerSize, reactFlow, createTaskAtFlowPosition]);

  const handleCanvasDoubleClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      // 仅在真正双击空白画布背景（.react-flow__pane 本身）时新建任务，
      // 避免双击连线、断开按钮、节点或浮层控件时误建任务。
      if (!target.classList.contains('react-flow__pane')) return;
      const flowPos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      createTaskAtFlowPosition(flowPos);
    },
    [reactFlow, createTaskAtFlowPosition],
  );

  const handleUnlinkEdge = React.useCallback(
    (sourceTaskId: string, targetTaskId: string) => {
      const target = taskById.get(targetTaskId);
      if (!target) return;
      const next = (target.blockedByIds ?? []).filter((id) => id !== sourceTaskId);
      const targetPos = resolved.unpositionedTaskIds.includes(target.id)
        ? normalizeTaskGraphPosition(effectivePositions.get(target.id))
        : null;
      const otherUnpositioned = collectUnpositionedPatches(target.id);
      if (otherUnpositioned.length > 0) {
        commitBatchGraphPositions(otherUnpositioned, { silentError: true });
      }
      updateTask.mutate(
        {
          id: target.id,
          data: targetPos
            ? { blockedByIds: next, graphPosition: targetPos }
            : { blockedByIds: next },
        },
        {
          onSuccess: () => setSelectedEdgeId(null),
          onError: () => toast.error(t('common:saveFailed')),
        },
      );
    },
    [
      taskById,
      resolved.unpositionedTaskIds,
      effectivePositions,
      collectUnpositionedPatches,
      commitBatchGraphPositions,
      updateTask,
      t,
    ],
  );

  const handleAutoLayout = React.useCallback(
    (nextDirection: GraphLayoutDirection) => {
      writeStoredGraphDirection(projectId, nextDirection);
      pinnedRef.current = { projectId, positions: new Map() };
      setDirection(nextDirection);
      const nextPositions = computeAutoLayoutPositions(graphModel, nextDirection);
      const changedPatches = graphModel.projectTasks
        .map((task) => {
          const pos = nextPositions.get(task.id);
          if (!pos) return null;
          const curr = normalizeTaskGraphPosition(task.graphPosition);
          if (curr && curr.x === pos.x && curr.y === pos.y) return null;
          return { id: task.id, graphPosition: pos };
        })
        .filter((item): item is { id: string; graphPosition: TaskGraphPosition } => item !== null);

      if (fitViewRafRef.current != null) {
        cancelAnimationFrame(fitViewRafRef.current);
      }
      fitViewRafRef.current = requestAnimationFrame(() => {
        fitViewRafRef.current = null;
        void reactFlow.fitView({ padding: GRAPH_FIT_VIEW_PADDING, duration: 220 });
      });

      commitBatchGraphPositions(changedPatches);
    },
    [projectId, graphModel, commitBatchGraphPositions, reactFlow],
  );

  const handleRevealExternal = React.useCallback(
    (taskId: string) => {
      void revealTask(taskId);
    },
    [revealTask],
  );

  // Quick Find / 外部依赖链接跳转（Reveal）：定位到目标节点并浮起编辑卡片。
  React.useEffect(() => {
    if (!revealId || !taskById.has(revealId)) return;
    const pos = effectivePositions.get(revealId);
    if (pos) {
      void reactFlow.setCenter(pos.x + GRAPH_NODE_WIDTH / 2, pos.y + GRAPH_NODE_HEIGHT / 2, {
        zoom: 1,
        duration: 240,
      });
    }
    setSelectedNodeId(revealId);
    setExpandedId(revealId);
    useUiInteractionStore.getState().setRevealId(null);
  }, [revealId, taskById, effectivePositions, reactFlow, setExpandedId]);

  const nodes = React.useMemo<GraphFlowNode[]>(() => {
    const sourcePosition = direction === 'TB' ? Position.Bottom : Position.Right;
    const targetPosition = direction === 'TB' ? Position.Top : Position.Left;
    const inProjectNodes: TaskGraphFlowNode[] = graphModel.projectTasks.map((task) => {
      const pos = effectivePositions.get(task.id) ?? { x: 0, y: 0 };
      const inChain = hasFocusHighlight && highlight.nodeIds.has(task.id);
      const isExpanded = expandedId === task.id;
      const isElevated = isExpanded || collapsingId === task.id;
      return {
        id: task.id,
        type: 'taskNode',
        position: pos,
        sourcePosition,
        targetPosition,
        selected: selectedNodeId === task.id,
        draggable: !isElevated,
        zIndex: isElevated ? 1000 : undefined,
        data: {
          task,
          headingTitle: task.headingId ? (headingTitles.get(task.headingId) ?? null) : null,
          direction,
          isFocusedChain: inChain,
          isDimmed: hasFocusHighlight && !inChain,
          isExpanded,
          onToggleComplete: handleToggleComplete,
          onOpenEditor: handleOpenEditor,
          onCloseEditor: handleCloseEditor,
          onCreateSuccessor: handleCreateSuccessor,
        },
      };
    });

    const extNodes: ExternalBridgeFlowNode[] = graphModel.externalNodes.map((ext) => {
      const pos = effectivePositions.get(ext.id) ?? { x: 0, y: 0 };
      const inChain = hasFocusHighlight && highlight.nodeIds.has(ext.id);
      return {
        id: ext.id,
        type: 'externalNode',
        position: pos,
        sourcePosition,
        targetPosition,
        draggable: false,
        selectable: false,
        data: {
          ref: ext.ref,
          projectTitle: ext.projectTitle,
          direction,
          isFocusedChain: inChain,
          isDimmed: hasFocusHighlight && !inChain,
          onReveal: handleRevealExternal,
        },
      };
    });

    return [...inProjectNodes, ...extNodes];
  }, [
    graphModel.projectTasks,
    graphModel.externalNodes,
    effectivePositions,
    hasFocusHighlight,
    highlight.nodeIds,
    selectedNodeId,
    headingTitles,
    direction,
    expandedId,
    collapsingId,
    handleToggleComplete,
    handleOpenEditor,
    handleCloseEditor,
    handleCreateSuccessor,
    handleRevealExternal,
  ]);

  const nodeIdsRef = React.useRef<string[]>([]);
  nodeIdsRef.current = nodes.map((node) => node.id);

  // LR ↔ TB 切换会改变节点 Handle 所在边（Left/Right ↔ Top/Bottom）；
  // 在绘制前同步通知 React Flow 重测端口位置，避免连线先用旧端口闪一帧再跳位。
  React.useLayoutEffect(() => {
    if (prevDirectionRef.current === direction) return;
    prevDirectionRef.current = direction;
    if (nodeIdsRef.current.length > 0) {
      updateNodeInternals(nodeIdsRef.current);
    }
  }, [direction, updateNodeInternals]);

  const edges = React.useMemo<DependencyGraphFlowEdge[]>(
    () =>
      graphModel.edges.map((edge) => {
        const inChain = hasFocusHighlight && highlight.edgeIds.has(edge.id);
        const selected = selectedEdgeId === edge.id;
        const color =
          selected || inChain
            ? 'hsl(var(--primary-text))'
            : hasFocusHighlight
              ? 'hsl(var(--muted-foreground) / 0.18)'
              : 'hsl(var(--muted-foreground) / 0.55)';
        return {
          id: edge.id,
          type: 'dependencyEdge',
          source: edge.source,
          target: edge.target,
          selected,
          selectable: !edge.external || taskById.has(edge.targetTaskId),
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color,
          },
          data: {
            sourceTaskId: edge.sourceTaskId,
            targetTaskId: edge.targetTaskId,
            external: edge.external,
            removable: taskById.has(edge.targetTaskId),
            isFocusedChain: inChain,
            isDimmed: hasFocusHighlight && !inChain,
            onUnlink: handleUnlinkEdge,
          },
        };
      }),
    [graphModel.edges, hasFocusHighlight, highlight.edgeIds, selectedEdgeId, taskById, handleUnlinkEdge],
  );

  const handleNodesChange = React.useCallback<OnNodesChange<GraphFlowNode>>(
    (changes) => {
      // 仅在拖拽过程中同步本地位置以保持 60fps 流畅手感，松手再落盘。
      const posUpdates: Record<string, TaskGraphPosition> = {};
      let hasPos = false;
      for (const change of changes.getByType('position')) {
        if (change.position && !isExternalNodeId(change.id)) {
          posUpdates[change.id] = {
            x: Math.round(change.position.x) || 0,
            y: Math.round(change.position.y) || 0,
          };
          hasPos = true;
        }
      }
      if (hasPos) {
        setDragOverrides((prev) => ({ ...prev, ...posUpdates }));
      }
    },
    [],
  );

  const handleNodeDragStop = React.useCallback<OnNodeDrag<GraphFlowNode>>(
    (_event, node) => {
      if (isExternalNodeId(node.id)) return;
      const next = normalizeTaskGraphPosition(node.position);
      if (!next) return;
      const current = taskById.get(node.id)?.graphPosition;
      if (current && current.x === next.x && current.y === next.y) return;

      const otherUnpositioned = collectUnpositionedPatches(node.id);
      if (otherUnpositioned.length > 0) {
        commitBatchGraphPositions([{ id: node.id, graphPosition: next }, ...otherUnpositioned]);
        return;
      }

      updateTask.mutate(
        { id: node.id, data: { graphPosition: next } },
        {
          onError: () => {
            setDragOverrides((prev) => {
              const copy = { ...prev };
              delete copy[node.id];
              return copy;
            });
            toast.error(t('common:saveFailed'));
          },
        },
      );
    },
    [taskById, collectUnpositionedPatches, commitBatchGraphPositions, updateTask, t],
  );

  const isValidConnection = React.useCallback(
    (connection: Edge | Connection): boolean => {
      const { source, target } = connection;
      if (!source || !target || source === target) return false;
      if (isExternalNodeId(source) || isExternalNodeId(target)) return false;
      const targetTask = taskById.get(target);
      if (!targetTask) return false;
      const existing = targetTask.blockedByIds ?? [];
      if (existing.includes(source)) return false;
      return !blockedByCreatesCycle(target, [...existing, source], blockedByProbe);
    },
    [taskById, blockedByProbe],
  );

  const handleConnect = React.useCallback(
    (connection: Connection) => {
      const { source, target } = connection;
      if (!source || !target || source === target) return;
      if (isExternalNodeId(source) || isExternalNodeId(target)) return;
      const targetTask = taskById.get(target);
      if (!targetTask) return;
      const existing = targetTask.blockedByIds ?? [];
      if (existing.includes(source)) return;
      const next = [...existing, source];
      if (blockedByCreatesCycle(target, next, blockedByProbe)) {
        toast.error(t('task:dependencyCycleError'));
        return;
      }
      const targetPos = resolved.unpositionedTaskIds.includes(target)
        ? normalizeTaskGraphPosition(effectivePositions.get(target))
        : null;
      const otherUnpositioned = collectUnpositionedPatches(target);
      if (otherUnpositioned.length > 0) {
        commitBatchGraphPositions(otherUnpositioned, { silentError: true });
      }
      updateTask.mutate(
        {
          id: target,
          data: targetPos
            ? { blockedByIds: next, graphPosition: targetPos }
            : { blockedByIds: next },
        },
        {
          onError: (err) => {
            const msg = err instanceof Error ? err.message : '';
            toast.error(
              /cycle|itself/i.test(msg) ? t('task:dependencyCycleError') : t('common:saveFailed'),
            );
          },
        },
      );
    },
    [
      taskById,
      blockedByProbe,
      resolved.unpositionedTaskIds,
      effectivePositions,
      collectUnpositionedPatches,
      commitBatchGraphPositions,
      updateTask,
      t,
    ],
  );

  // Backspace / Delete 仅在明确选中某条可删除连线且浮层编辑关闭时断连，绝不误删任务节点。
  const handleCanvasKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (expandedId) return;
      const targetEl = e.target as HTMLElement;
      if (
        targetEl.tagName === 'INPUT' ||
        targetEl.tagName === 'TEXTAREA' ||
        targetEl.isContentEditable
      ) {
        return;
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && selectedEdgeId) {
        const edge = graphModel.edges.find((item) => item.id === selectedEdgeId);
        if (edge && taskById.has(edge.targetTaskId)) {
          e.preventDefault();
          e.stopPropagation();
          handleUnlinkEdge(edge.sourceTaskId, edge.targetTaskId);
        }
      }
    },
    [expandedId, selectedEdgeId, graphModel.edges, taskById, handleUnlinkEdge],
  );

  const isFilteredEmpty = Boolean(visibleTaskIds && graphModel.projectTasks.length === 0 && tasks.length > 0);
  const isProjectEmpty = graphModel.projectTasks.length === 0 && !isFilteredEmpty;

  const zoomPercent = Math.round(viewport.zoom * 100);

  return (
    <div
      ref={containerRef}
      data-testid="project-graph-canvas"
      tabIndex={-1}
      onKeyDown={handleCanvasKeyDown}
      onDoubleClick={handleCanvasDoubleClick}
      className="taskora-graph-canvas relative h-full w-full overflow-hidden bg-background focus:outline-none"
    >
      {isProjectEmpty || isFilteredEmpty ? (
        <div
          data-testid="project-graph-empty"
          className="flex h-full flex-col items-center justify-center gap-3 px-6 pt-20 text-center"
        >
          <GitBranch className="h-10 w-10 text-muted-foreground/45" strokeWidth={1.5} aria-hidden />
          <p className="max-w-sm text-body text-muted-foreground">
            {isFilteredEmpty ? (filteredEmptyHint ?? t('tag:filterEmpty')) : t('project:graphEmptyHint')}
          </p>
          {isProjectEmpty && (
            <Button type="button" size="sm" onClick={handleCreateTask} className="gap-1.5">
              <Plus className="h-4 w-4" aria-hidden />
              <span>{t('project:graphAddTask')}</span>
            </Button>
          )}
        </div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={handleNodesChange}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          isValidConnection={isValidConnection}
          onNodeClick={(_event, node) => {
            if (isExternalNodeId(node.id)) return;
            if (expandedId && expandedId !== node.id) {
              setExpandedId(null);
            }
            setSelectedNodeId(node.id);
            setSelectedEdgeId(null);
            // 移动端点击节点直接原地展开任务卡片并居中视野；桌面端单击聚焦依赖链、双击或点编辑图标原地展开。
            if (!isDesktop) {
              setExpandedId(node.id);
              const pos = effectivePositions.get(node.id);
              if (pos) {
                void reactFlow.setCenter(pos.x + GRAPH_NODE_WIDTH / 2, pos.y + 120, {
                  zoom: 1,
                  duration: 200,
                });
              }
            }
          }}
          onEdgeClick={(_event, edge) => {
            if (expandedId) setExpandedId(null);
            setSelectedEdgeId(edge.id);
            setSelectedNodeId(null);
          }}
          onEdgeDoubleClick={(event) => {
            event.stopPropagation();
          }}
          onPaneClick={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
            if (expandedId) setExpandedId(null);
          }}
          fitView
          fitViewOptions={{ padding: GRAPH_FIT_VIEW_PADDING }}
          minZoom={0.35}
          maxZoom={1.6}
          deleteKeyCode={null}
          nodesConnectable={isDesktop}
          panOnDrag
          zoomOnPinch
          zoomOnDoubleClick={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
        </ReactFlow>
      )}

      {/* 底部居中单一胶囊悬浮 Dock：合并新建、LR/TB 整理与缩放控制，替代默认 React Flow 控件框，四角保持零噪音。 */}
      <div
        role="toolbar"
        aria-label={t('project:graphToolbar')}
        className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/75 bg-card/95 px-2 py-1 shadow-popover backdrop-blur-md"
      >
        <Button
          type="button"
          size="sm"
          onClick={handleCreateTask}
          className="h-7 gap-1 rounded-full px-3 text-meta font-medium"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          <span>{t('project:graphAddTask')}</span>
        </Button>

        <div className="mx-0.5 h-4 w-px bg-border/80" aria-hidden />

        <Hint label={t('project:graphDirectionLR')}>
          <button
            type="button"
            aria-label={t('project:graphDirectionLR')}
            aria-pressed={direction === 'LR'}
            onClick={() => handleAutoLayout('LR')}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              direction === 'LR'
                ? 'bg-muted text-foreground'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
            )}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </Hint>
        <Hint label={t('project:graphDirectionTB')}>
          <button
            type="button"
            aria-label={t('project:graphDirectionTB')}
            aria-pressed={direction === 'TB'}
            onClick={() => handleAutoLayout('TB')}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              direction === 'TB'
                ? 'bg-muted text-foreground'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
            )}
          >
            <ArrowDownUp className="h-3.5 w-3.5" aria-hidden />
          </button>
        </Hint>

        <Hint label={t('project:graphAutoLayout')}>
          <button
            type="button"
            aria-label={t('project:graphAutoLayout')}
            disabled={graphModel.projectTasks.length === 0}
            onClick={() => handleAutoLayout(direction)}
            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-meta font-medium text-muted-foreground transition-colors duration-fast hover:bg-muted hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            <span className="max-sm:hidden">{t('project:graphAutoLayout')}</span>
          </button>
        </Hint>

        <div className="mx-0.5 h-4 w-px bg-border/80 max-sm:hidden" aria-hidden />

        <div className="flex items-center gap-0.5 max-sm:hidden">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => void reactFlow.zoomOut({ duration: 160 })}
            className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-fast hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden />
          </button>
          <Hint label={t('project:graphFitView')}>
            <button
              type="button"
              aria-label={t('project:graphFitView')}
              onClick={() => void reactFlow.fitView({ padding: GRAPH_FIT_VIEW_PADDING, duration: 220 })}
              className="flex h-7 min-w-[44px] items-center justify-center rounded-full px-1.5 text-meta tabular-nums text-muted-foreground transition-colors duration-fast hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {zoomPercent}%
            </button>
          </Hint>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => void reactFlow.zoomIn({ duration: 160 })}
            className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-fast hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
