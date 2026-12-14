import * as React from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ProjectHeadingResponseDto, TaskResponseDto } from '@taskora/shared';

import { cn } from '@/lib/utils';
import { keyboardDragData } from '../../lib/appDnd';
import { flipId, noLayoutAnimation, noopSortingStrategy } from '../../lib/dnd';
import { MAGIC_PLUS_DRAFT_ID } from '../../lib/magicPlus';
import { ProjectHeadingRow } from './ProjectHeadingRow';
import { ProjectBoardCard } from './ProjectBoardCard';
import { UNGROUPED, containerId, headingId, taskId, type ContainerId } from './projectLayout';

interface ColumnCardListProps {
  colId: ContainerId;
  taskIds: string[];
  taskMap: Map<string, TaskResponseDto>;
  activeTaskId: string | null;
  dragDisabled: boolean;
  flipDisabled?: boolean;
  selectedIds: string[];
  expandedId: string | null;
  onRowClick: (id: string) => void;
  onToggleComplete: (task: TaskResponseDto) => void;
}

function ColumnCardList({
  colId,
  taskIds,
  taskMap,
  activeTaskId,
  dragDisabled,
  flipDisabled = false,
  selectedIds,
  expandedId,
  onRowClick,
  onToggleComplete,
}: ColumnCardListProps) {
  const { setNodeRef } = useDroppable({ id: containerId(colId) });
  return (
    <SortableContext items={taskIds.map(taskId)} strategy={noopSortingStrategy}>
      <div
        ref={setNodeRef}
        data-task-container={colId}
        data-board-column-cards={colId}
        // 显式 overflow-x-hidden + 内层 overflow-clip：卡片 FLIP 平移动画不会把临时
        // transform 算进外层滚动容器的 scrollWidth/scrollHeight，避免拖拽时闪出横/竖滚动条。
        className="min-h-3 rounded-md md:min-h-0 md:flex-1 md:overflow-y-auto md:overflow-x-hidden"
      >
        <div className="flex flex-col gap-2 overflow-clip p-0.5">
          {taskIds.map((id) => {
            const task = taskMap.get(id);
            if (!task) return null;
            return (
              <ProjectBoardCard
                key={id}
                task={task}
                placeholder={activeTaskId === id || id === MAGIC_PLUS_DRAFT_ID}
                dragDisabled={dragDisabled}
                flipDisabled={flipDisabled}
                selected={selectedIds.includes(id)}
                expanded={expandedId === id}
                onRowClick={() => onRowClick(id)}
                onToggleComplete={() => onToggleComplete(task)}
              />
            );
          })}
        </div>
      </div>
    </SortableContext>
  );
}

interface AddTaskButtonProps {
  onAddTask: () => void;
  disabled?: boolean;
}

function ColumnAddTaskButton({ onAddTask, disabled }: AddTaskButtonProps) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onAddTask();
      }}
      className="mt-2 flex h-8 w-full shrink-0 items-center gap-1.5 rounded-md px-2 text-meta text-muted-foreground transition-colors duration-fast hover:bg-sidebar-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-md:h-10"
    >
      <Plus className="h-3.5 w-3.5 shrink-0" />
      <span>{t('task:addTask')}</span>
    </button>
  );
}

interface UngroupedColumnProps extends Omit<ColumnCardListProps, 'colId'> {
  onAddTask: () => void;
  addTaskPending?: boolean;
}

/**
 * 常驻最左侧的「未分组」列（仅 Tag 过滤且无命中时隐藏）：不可排序、不可归档/删除。
 * 列槽采用 bg-sidebar，标题用 text-foreground 满足 >= 4.5:1 对比度。
 * See ADR 2026-12-14-project-board-surface-contract.
 */
export function UngroupedBoardColumn({
  onAddTask,
  addTaskPending,
  ...listProps
}: UngroupedColumnProps) {
  const { t } = useTranslation();
  return (
    <section
      data-board-column={UNGROUPED}
      aria-label={t('project:boardUngrouped')}
      className="flex flex-col rounded-lg bg-sidebar p-2 max-md:w-[85vw] max-md:shrink-0 max-md:snap-center md:max-h-full md:min-w-[280px] md:max-w-[420px] md:flex-1"
    >
      <div className="mb-1.5 flex min-h-8 shrink-0 items-center px-1.5 py-0.5">
        <span className="truncate text-section font-semibold text-foreground">
          {t('project:boardUngrouped')}
        </span>
      </div>
      <ColumnCardList {...listProps} colId={UNGROUPED} />
      <ColumnAddTaskButton onAddTask={onAddTask} disabled={addTaskPending} />
    </section>
  );
}

interface HeadingColumnProps extends Omit<ColumnCardListProps, 'colId'> {
  heading: ProjectHeadingResponseDto;
  headingSelected: boolean;
  /** 正在拖拽该列本身：原列槽保留尺寸但不可见，由 DragOverlay 跟手。 */
  placeholder?: boolean;
  /** 正在横向拖拽任意列：把 flipId 挂在列容器上整体平移动画，卡片级 flipId 同步关闭。 */
  flipColumn?: boolean;
  onAddTask: () => void;
  addTaskPending?: boolean;
}

/**
 * 对应一条 Project Heading 的看板列：支持列头横向拖拽重排、原地重命名与完整 Heading 菜单。
 * 桌面端自适应列宽并列内独立滚动，手机端 85vw 横向 scroll-snap 吸附。
 * 位移动画统一交由 useFlipList（配合 noopSortingStrategy），不叠加 dnd-kit 排序 transform。
 * See ADR 2026-12-14-project-board-surface-contract.
 */
export function HeadingBoardColumn({
  heading,
  headingSelected,
  placeholder = false,
  flipColumn = false,
  onAddTask,
  addTaskPending,
  ...listProps
}: HeadingColumnProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef } = useSortable({
    id: headingId(heading.id),
    animateLayoutChanges: noLayoutAnimation,
    disabled: listProps.dragDisabled,
    data: keyboardDragData,
  });

  return (
    <section
      ref={setNodeRef}
      data-board-column={heading.id}
      data-testid={placeholder ? `heading-placeholder-${heading.id}` : undefined}
      aria-label={heading.title || t('project:headingPlaceholder')}
      aria-hidden={placeholder || undefined}
      {...(flipColumn && !placeholder ? flipId(headingId(heading.id)) : undefined)}
      className={cn(
        'flex flex-col rounded-lg bg-sidebar p-2 max-md:w-[85vw] max-md:shrink-0 max-md:snap-center md:max-h-full md:min-w-[280px] md:max-w-[420px] md:flex-1',
        placeholder && 'invisible',
      )}
    >
      <div className="mb-1.5 shrink-0">
        <ProjectHeadingRow
          heading={heading}
          variant="board"
          selected={headingSelected}
          dragHandleProps={listProps.dragDisabled ? undefined : { ...attributes, ...listeners }}
        />
      </div>
      <ColumnCardList {...listProps} colId={heading.id} />
      <ColumnAddTaskButton onAddTask={onAddTask} disabled={addTaskPending} />
    </section>
  );
}
