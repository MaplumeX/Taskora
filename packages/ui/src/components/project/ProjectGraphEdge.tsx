import * as React from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

export interface DependencyGraphEdgeData extends Record<string, unknown> {
  sourceTaskId: string;
  targetTaskId: string;
  external: boolean;
  removable: boolean;
  isFocusedChain: boolean;
  isDimmed: boolean;
  onUnlink: (sourceTaskId: string, targetTaskId: string) => void;
}

export type DependencyGraphFlowEdge = Edge<DependencyGraphEdgeData, 'dependencyEdge'>;

/**
 * 依赖图有向连线：选中时在中点浮现断开按钮（支持 Undo），聚焦节点时高亮整条上下游链路。
 * See ADR 2026-12-14-task-dependency-graph-canvas.
 */
export const ProjectGraphEdge = React.memo(function ProjectGraphEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  selected,
  data,
}: EdgeProps<DependencyGraphFlowEdge>) {
  const { t } = useTranslation();
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const isFocusedChain = data?.isFocusedChain ?? false;
  const isDimmed = data?.isDimmed ?? false;
  const external = data?.external ?? false;
  const removable = data?.removable ?? false;

  const stroke = selected || isFocusedChain
    ? 'hsl(var(--primary-text))'
    : isDimmed
      ? 'hsl(var(--muted-foreground) / 0.18)'
      : 'hsl(var(--muted-foreground) / 0.55)';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke,
          strokeWidth: selected ? 2.25 : isFocusedChain ? 2 : 1.5,
          strokeDasharray: external ? '4 3' : undefined,
        }}
      />
      {selected && removable && data && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
              zIndex: 1002,
            }}
            className="nodrag nopan"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label={t('project:graphUnlinkEdge')}
              data-testid={`unlink-edge-${id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                data.onUnlink(data.sourceTaskId, data.targetTaskId);
              }}
              className={cn(
                'flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors duration-fast hover:border-destructive hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
