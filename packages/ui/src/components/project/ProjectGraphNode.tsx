import * as React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowUpRight, GitBranchPlus, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  isTaskBlocked,
  type TaskDependencyRef,
  type TaskResponseDto,
} from '@taskora/shared';

import { TaskItem } from '@/components/task/TaskItem';
import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import { GRAPH_NODE_HEIGHT, type GraphLayoutDirection } from './projectGraphLayout';

/** 与 TaskItem.tsx 的 EXPAND_MS 及 --duration-expand 保持一致，保证收起动画播完再释放高度锁。 */
const EXPAND_MS = 200;

export interface TaskGraphNodeData extends Record<string, unknown> {
  task: TaskResponseDto;
  headingTitle: string | null;
  direction: GraphLayoutDirection;
  isFocusedChain: boolean;
  isDimmed: boolean;
  isExpanded: boolean;
  onToggleComplete: (task: TaskResponseDto) => void;
  onOpenEditor: (taskId: string) => void;
  onCloseEditor: () => void;
  onCreateSuccessor: (task: TaskResponseDto) => void;
}

export type TaskGraphFlowNode = Node<TaskGraphNodeData, 'taskNode'>;

export interface ExternalBridgeNodeData extends Record<string, unknown> {
  ref: TaskDependencyRef;
  projectTitle: string | null;
  direction: GraphLayoutDirection;
  isFocusedChain: boolean;
  isDimmed: boolean;
  onReveal: (taskId: string) => void;
}

export type ExternalBridgeFlowNode = Node<ExternalBridgeNodeData, 'externalNode'>;

function handlePositions(direction: GraphLayoutDirection) {
  return direction === 'TB'
    ? { target: Position.Top, source: Position.Bottom }
    : { target: Position.Left, source: Position.Right };
}

/**
 * 依赖图项目内任务节点：固定宽 300px（与看板卡片同宽），始终挂载同一份
 * TaskItem（variant="board"）以完整保留原生展开 / 收起过渡动画；
 * 展开及收起动画期间锁定外层节点高度并以 absolute 叠在原位，确保 React Flow
 * 测量尺寸、端口坐标、连线与周边节点零位移。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export const TaskGraphNode = React.memo(function TaskGraphNode({
  data,
  selected,
  width,
  height,
}: NodeProps<TaskGraphFlowNode>) {
  const { t } = useTranslation();
  const {
    task,
    direction,
    isFocusedChain,
    isDimmed,
    isExpanded,
    onToggleComplete,
    onOpenEditor,
    onCloseEditor,
    onCreateSuccessor,
  } = data;

  const nodeRef = React.useRef<HTMLDivElement>(null);
  const lastCollapsedHeightRef = React.useRef<number>(GRAPH_NODE_HEIGHT);

  // 渲染期同步感知 true → false 跳变，避免收起首帧掉出绝对定位导致外框闪高。
  const [collapsing, setCollapsing] = React.useState(false);
  const [prevExpanded, setPrevExpanded] = React.useState(isExpanded);
  if (isExpanded !== prevExpanded) {
    setPrevExpanded(isExpanded);
    if (isExpanded) {
      if (collapsing) setCollapsing(false);
    } else {
      setCollapsing(true);
    }
  }

  React.useEffect(() => {
    if (!collapsing) return;
    const timer = window.setTimeout(() => setCollapsing(false), EXPAND_MS + 30);
    return () => window.clearTimeout(timer);
  }, [collapsing]);

  const isOverlayActive = isExpanded || collapsing;

  // 仅在静息态记录自然折叠高度，展开与收起动画期间锁定为该像素高度。
  React.useLayoutEffect(() => {
    if (isOverlayActive) return;
    const el = nodeRef.current;
    if (el && el.offsetHeight > 0) {
      lastCollapsedHeightRef.current = el.offsetHeight;
    }
  });

  // React Flow 新挂载节点在 ResizeObserver 首测完成前带 visibility: hidden，
  // 浏览器会静默忽略其内部 input.focus()；等待节点可见后自动将焦点交给标题输入框，
  // 与列表 / 看板新建任务后立即输入标题的体验保持一致。
  const focusedForExpandRef = React.useRef(false);
  React.useEffect(() => {
    if (!isExpanded) {
      focusedForExpandRef.current = false;
      return;
    }
    if (focusedForExpandRef.current) return;

    let rafId = 0;
    let attempts = 0;
    const tryFocusTitle = () => {
      const root = nodeRef.current;
      if (!root) return;
      const input = root.querySelector<HTMLInputElement>('[data-selection-row] input');
      if (!input) {
        if (attempts < 12) {
          attempts += 1;
          rafId = requestAnimationFrame(tryFocusTitle);
        }
        return;
      }
      if (root.contains(document.activeElement)) {
        focusedForExpandRef.current = true;
        return;
      }
      const visible =
        typeof window.getComputedStyle !== 'function' ||
        window.getComputedStyle(input).visibility !== 'hidden';
      if (!visible) {
        if (attempts < 12) {
          attempts += 1;
          rafId = requestAnimationFrame(tryFocusTitle);
        }
        return;
      }
      input.focus();
      const len = input.value.length;
      input.setSelectionRange(len, len);
      if (document.activeElement === input) {
        focusedForExpandRef.current = true;
      } else if (attempts < 12) {
        attempts += 1;
        rafId = requestAnimationFrame(tryFocusTitle);
      }
    };

    rafId = requestAnimationFrame(tryFocusTitle);
    return () => cancelAnimationFrame(rafId);
  }, [isExpanded, task.id, width, height]);

  const blocked = isTaskBlocked(task);
  const pos = handlePositions(direction);
  const highlighted = Boolean(selected && !isOverlayActive);

  return (
    <div
      ref={nodeRef}
      data-graph-node={task.id}
      data-blocked={blocked ? 'true' : undefined}
      style={isOverlayActive ? { height: lastCollapsedHeightRef.current } : undefined}
      onDoubleClick={(e) => {
        if (isOverlayActive) return;
        e.stopPropagation();
        onOpenEditor(task.id);
      }}
      className={cn(
        'group/gnode relative w-[300px] text-left select-none transition-opacity duration-fast',
        isDimmed && 'opacity-30',
      )}
    >
      {/* 悬停 / 选中时在卡片右上缘浮现轻量操作胶囊，静息态不侵占标题宽度；展开/收起过渡期间隐藏。 */}
      {!isOverlayActive && (
        <div
          className={cn(
            'nodrag nopan absolute -top-3 right-2.5 z-10 flex items-center gap-0.5 rounded-full border border-border/80 bg-card px-1 py-0.5 shadow-sm transition-opacity duration-fast',
            highlighted
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover/gnode:pointer-events-auto group-hover/gnode:opacity-100 max-md:pointer-events-auto max-md:opacity-100',
          )}
        >
          <Hint label={t('task:createSuccessor')}>
            <button
              type="button"
              aria-label={t('task:createSuccessor')}
              onClick={(e) => {
                e.stopPropagation();
                onCreateSuccessor(task);
              }}
              className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <GitBranchPlus className="h-3 w-3" aria-hidden />
            </button>
          </Hint>
          <Hint label={t('project:graphEditTask')}>
            <button
              type="button"
              aria-label={t('project:graphEditTask')}
              onClick={(e) => {
                e.stopPropagation();
                onOpenEditor(task.id);
              }}
              className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Pencil className="h-3 w-3" aria-hidden />
            </button>
          </Hint>
        </div>
      )}

      <Handle
        type="target"
        position={pos.target}
        aria-label={t('project:graphHandlePredecessor')}
        className={cn(
          '!h-2.5 !w-2.5 !border-[1.5px] !border-muted-foreground/65 !bg-card !opacity-0 transition-[opacity,background-color,border-color] duration-fast hover:!border-primary hover:!bg-primary max-md:!pointer-events-none max-md:!opacity-0',
          isOverlayActive ? '!pointer-events-none !opacity-0' : 'group-hover/gnode:!opacity-100',
        )}
      />

      {/* 始终挂载同一份 TaskItem：折叠态在文档流内撑出节点原尺寸，展开/收起过渡期间切换为 absolute 覆盖层，
          完整保留 grid-rows-[0fr↔1fr] 与 shadow-row-lift 原生过渡动画，且不改变外层节点尺寸。 */}
      <div
        data-testid={isExpanded ? 'graph-expanded-card' : undefined}
        onClick={isOverlayActive ? (e) => e.stopPropagation() : undefined}
        onDoubleClick={isOverlayActive ? (e) => e.stopPropagation() : undefined}
        className={cn(
          'rounded-md',
          isOverlayActive
            ? 'nodrag nopan nowheel absolute inset-x-0 top-0 z-30 select-text'
            : cn(
                'relative',
                !highlighted &&
                  (isFocusedChain
                    ? 'ring-1 ring-primary/35 shadow-sm'
                    : blocked
                      ? '[&_[data-task-card]]:bg-sidebar'
                      : 'shadow-[0_1px_3px_hsl(var(--shadow-color)/0.06),0_1px_1px_hsl(var(--shadow-color)/0.03)]'),
              ),
        )}
      >
        <TaskItem
          task={task}
          variant="board"
          hidePlacement
          selectionState={isExpanded ? 'expanded' : selected ? 'selected' : 'idle'}
          onRowClick={isExpanded ? onCloseEditor : undefined}
          onToggleComplete={() => onToggleComplete(task)}
        />
      </div>

      <Handle
        type="source"
        position={pos.source}
        aria-label={t('project:graphHandleSuccessor')}
        className={cn(
          '!h-2.5 !w-2.5 !border-[1.5px] !border-muted-foreground/65 !bg-card !opacity-0 transition-[opacity,background-color,border-color] duration-fast hover:!border-primary hover:!bg-primary max-md:!pointer-events-none max-md:!opacity-0',
          isOverlayActive ? '!pointer-events-none !opacity-0' : 'group-hover/gnode:!opacity-100',
        )}
      />
    </div>
  );
});

/**
 * 1-hop 跨项目只读外部桥接节点：点击经 useRevealTask 跳转到所在项目或任务。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export const ExternalBridgeGraphNode = React.memo(function ExternalBridgeGraphNode({
  data,
}: NodeProps<ExternalBridgeFlowNode>) {
  const { t } = useTranslation();
  const { ref, projectTitle, direction, isFocusedChain, isDimmed, onReveal } = data;
  const pos = handlePositions(direction);

  return (
    <button
      type="button"
      data-graph-external-node={ref.id}
      onClick={(e) => {
        e.stopPropagation();
        onReveal(ref.id);
      }}
      className={cn(
        'nodrag group/ext relative flex w-[208px] flex-col gap-0.5 rounded-md border border-dashed px-2.5 py-2 text-left transition-[border-color,opacity,background-color] duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isFocusedChain
          ? 'border-primary/40 bg-muted'
          : 'border-border bg-muted/65 hover:border-muted-foreground/60 hover:bg-muted',
        isDimmed && 'opacity-35',
      )}
    >
      <Handle
        type="target"
        position={pos.target}
        isConnectable={false}
        className="!h-1.5 !w-1.5 !border-0 !bg-muted-foreground/45"
      />
      <div className="flex items-center justify-between gap-1 text-meta text-muted-foreground">
        <span className="truncate">
          {projectTitle ?? t('project:graphExternalTask')}
        </span>
        <ArrowUpRight
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-fast group-hover/ext:translate-x-0.5 group-hover/ext:-translate-y-0.5"
          aria-hidden
        />
      </div>
      <span title={ref.title} className="truncate text-body font-medium text-foreground">
        {ref.title}
      </span>
      <Handle
        type="source"
        position={pos.source}
        isConnectable={false}
        className="!h-1.5 !w-1.5 !border-0 !bg-muted-foreground/45"
      />
    </button>
  );
});
