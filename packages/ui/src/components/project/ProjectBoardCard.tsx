import * as React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import type { TaskResponseDto } from '@taskora/shared';

import { TaskItem } from '@/components/task/TaskItem';
import { useStableCallback } from '../../lib/useStableCallback';
import { flipId, noLayoutAnimation } from '../../lib/dnd';
import { taskId } from './projectLayout';

interface ProjectBoardCardProps {
  task: TaskResponseDto;
  placeholder: boolean;
  dragDisabled: boolean;
  /** 列拖拽期间由列容器统一 FLIP，关闭卡片级 flipId 避免父子位移叠加。 */
  flipDisabled?: boolean;
  selected: boolean;
  expanded: boolean;
  onRowClick: () => void;
  onToggleComplete: () => void;
}

const noop = () => undefined;

/**
 * 看板列内的可拖拽 Task 卡片：复用 TaskItem 的 `board` 形态（两层自适应卡片、
 * 列内原地展开与浮起阴影、禁用行级左右滑手势），只由指针/长按触发拖拽。
 * See ADR 2026-12-14-project-board-surface-contract.
 */
export const ProjectBoardCard = React.memo(function ProjectBoardCard({
  task,
  placeholder,
  dragDisabled,
  flipDisabled = false,
  selected,
  expanded,
  onRowClick,
  onToggleComplete,
}: ProjectBoardCardProps) {
  const stableRowClick = useStableCallback(onRowClick);
  const stableToggleComplete = useStableCallback(onToggleComplete);
  const { attributes, listeners, setNodeRef } = useSortable({
    id: taskId(task.id),
    animateLayoutChanges: noLayoutAnimation,
    disabled: { draggable: expanded || dragDisabled, droppable: false },
  });
  const pointerListeners = { ...listeners };
  delete pointerListeners.onKeyDown;

  return (
    <div
      ref={setNodeRef}
      data-sortable-task-id={task.id}
      // 不可见占位卡跨列移动时不参与 FLIP，避免 translate(±dx, ±dy) 撑出目标列滚动条。
      {...(flipDisabled || placeholder ? undefined : flipId(taskId(task.id)))}
      {...attributes}
      {...pointerListeners}
      tabIndex={-1}
    >
      {placeholder ? (
        <div
          data-testid={`task-placeholder-${task.id}`}
          className="invisible"
          aria-hidden="true"
        >
          <TaskItem
            task={task}
            variant="board"
            hidePlacement
            selectionState="idle"
            onToggleComplete={noop}
          />
        </div>
      ) : (
        <TaskItem
          task={task}
          variant="board"
          hidePlacement
          selectionState={expanded ? 'expanded' : selected ? 'selected' : 'idle'}
          onRowClick={stableRowClick}
          onToggleComplete={stableToggleComplete}
        />
      )}
    </div>
  );
});
