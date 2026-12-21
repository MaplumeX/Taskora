import * as React from 'react';
import {
  DragOverlay,
  getClientRect,
  type AutoScrollOptions,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ProjectHeadingResponseDto, TaskResponseDto } from '@taskora/shared';

import {
  useCompleteTask,
  useCreateProjectHeading,
  useCreateTask,
  useReorderProjectHeadingLayout,
  useSelectionScope,
  useSelectionStore,
  useTaskRowSelection,
  useUiInteractionStore,
  useUncancelTask,
  useUncompleteTask,
  type SelectionRow,
} from '@taskora/api';
import { EmptyState } from '@/components/common/EmptyState';
import { DragCountBadge } from '@/components/common/DragCountBadge';
import { TaskItem } from '@/components/task/TaskItem';
import { cn } from '@/lib/utils';
import { DragOverlayCard, useDndSurface } from '../../lib/appDnd';
import {
  dndListProps,
  dragGroupOf,
  dragOverlayWrapperClass,
  dragSelectionIds,
  noopSortingStrategy,
  useCollapseAfterDragStart,
  useFlipList,
} from '../../lib/dnd';
import {
  MAGIC_PLUS_DRAFT_ID,
  isMagicPlus,
  magicPlusDraftTask,
  useMagicPlusCreate,
} from '../../lib/magicPlus';
import { useLingeringExpanded } from '../../lib/useLingeringExpanded';
import type { SidebarDropPayload } from '@/components/layout/sidebarDrop';
import { registerBoardKeyboard } from '@/components/keyboard/boardNavigation';
import { HeadingBoardColumn, UngroupedBoardColumn } from './ProjectBoardColumn';
import {
  UNGROUPED,
  applyLayoutDrag,
  cloneLayout,
  filterLayout,
  findTaskContainer,
  headingId,
  isLayoutKey,
  layoutFromRowOrder,
  layoutWithHeadingFromTasks,
  layoutsEqual,
  mergeHiddenTasks,
  navigateBoardGrid,
  normalizeLayout,
  orderedTaskIds,
  placeTask,
  resolveBoardTaskCollision,
  resolveTaskPlacement,
  serializeLayout,
  taskId,
  visibleBoardColumns,
  withDragGroup,
  withoutTasks,
  type BoardRect,
  type BoardTaskCollisionResult,
  type ContainerId,
  type LayoutState,
  type TaskPlacementEdge,
} from './projectLayout';

/**
 * 看板横向自动滚动参数：桌面与手机端拖近左右边缘时平滑翻列，避免默认高速狂滚。
 * 显式关闭 layoutShiftCompensation：任务卡片跨列预览时占位节点会从源列卸载并挂载到目标列，
 * dnd-kit 默认的布局位移滚动补偿会把跨列位移当成意外布局跳动并强行横向 scrollBy，导致列在指针下跳动。
 * See ADR 2026-12-14-project-board-view.
 */
const BOARD_AUTO_SCROLL: AutoScrollOptions = {
  threshold: { x: 0.14, y: 0.12 },
  acceleration: 6,
  interval: 16,
  layoutShiftCompensation: false,
};

interface Props {
  projectId: string;
  tasks: TaskResponseDto[];
  headings: ProjectHeadingResponseDto[];
  visibleTaskIds?: ReadonlySet<string> | null;
  filteredEmptyHint?: string;
  hiddenTaskIds?: ReadonlySet<string> | null;
  /** 向外暴露当前可见列与布局，供二维键盘导航读取。 */
  onBoardGridChange?: (grid: { columns: ContainerId[]; layout: LayoutState }) => void;
}

const noop = () => undefined;
const taskIdOf = (task: TaskResponseDto) => task.id;

/**
 * 项目看板视图（Board View）：将未归档的 Project Heading 投影为横向列。
 * 复用全应用唯一 AppDndProvider（卡片跨列/列内排序、多选整组拖拽、Sidebar Drop、
 * 列头横向排序、Magic Plus 拖放新建），并与列表视图共用 projectLayout 纯函数。
 * See ADR 2026-12-14-project-board-view.
 */
export function ProjectBoardLayout({
  projectId,
  tasks: sourceTasks,
  headings,
  visibleTaskIds = null,
  filteredEmptyHint,
  hiddenTaskIds = null,
  onBoardGridChange,
}: Props) {
  const { t } = useTranslation();
  const filtering = visibleTaskIds != null;
  const unhiddenTasks = React.useMemo(
    () => (hiddenTaskIds ? sourceTasks.filter((task) => !hiddenTaskIds.has(task.id)) : sourceTasks),
    [sourceTasks, hiddenTaskIds],
  );
  const displayTasks = useLingeringExpanded(unhiddenTasks, taskIdOf);
  const fullLayoutRef = React.useRef<LayoutState | null>(null);
  fullLayoutRef.current = React.useMemo(
    () => (hiddenTaskIds ? normalizeLayout(sourceTasks, headings) : null),
    [hiddenTaskIds, sourceTasks, headings],
  );

  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const uncancelTask = useUncancelTask();
  const createTask = useCreateTask();
  const createHeading = useCreateProjectHeading();
  const reorderLayout = useReorderProjectHeadingLayout();
  const magicPlusContext = React.useMemo(() => ({ projectId }), [projectId]);
  const magicPlus = useMagicPlusCreate(magicPlusContext);

  const serverLayout = React.useMemo(
    () => normalizeLayout(displayTasks, headings),
    [displayTasks, headings],
  );

  const [draftLayout, setDraftLayout] = React.useState<LayoutState | null>(null);
  const [heldLayout, setHeldLayout] = React.useState<LayoutState | null>(null);
  const [activeKey, setActiveKey] = React.useState<string | null>(null);
  const [activeHeadingWidth, setActiveHeadingWidth] = React.useState<number | null>(null);
  const [dragGroup, setDragGroup] = React.useState<string[] | null>(null);
  const [collapsePending, setCollapsePending] = React.useState(false);
  const dragOriginRef = React.useRef<LayoutState | null>(null);
  const draftLayoutRef = React.useRef<LayoutState | null>(null);
  const dragGroupRef = React.useRef<string[] | null>(null);
  const lastTaskTargetRef = React.useRef<BoardTaskCollisionResult | null>(null);

  const setDraft = React.useCallback((next: LayoutState | null) => {
    draftLayoutRef.current = next;
    setDraftLayout(next);
  }, []);

  React.useEffect(() => {
    if (heldLayout && layoutsEqual(heldLayout, serverLayout)) {
      setHeldLayout(null);
    }
  }, [serverLayout, heldLayout]);

  const rawLayout = draftLayout ?? heldLayout ?? serverLayout;
  const layout = React.useMemo(
    () => (visibleTaskIds ? filterLayout(rawLayout, visibleTaskIds) : rawLayout),
    [rawLayout, visibleTaskIds],
  );
  const columns = React.useMemo(
    () => visibleBoardColumns(layout, filtering),
    [layout, filtering],
  );

  React.useEffect(() => {
    onBoardGridChange?.({ columns, layout });
  }, [columns, layout, onBoardGridChange]);

  const flip = useFlipList<HTMLDivElement>(layout);

  const taskMap = React.useMemo(() => {
    const map = new Map(sourceTasks.map((task) => [task.id, task]));
    for (const task of displayTasks) map.set(task.id, task);
    if (activeKey && isMagicPlus(activeKey)) {
      map.set(MAGIC_PLUS_DRAFT_ID, magicPlusDraftTask(magicPlus.context));
    }
    return map;
  }, [sourceTasks, displayTasks, activeKey, magicPlus.context]);

  const headingMap = React.useMemo(
    () => new Map(headings.map((heading) => [heading.id, heading])),
    [headings],
  );

  const { selectedIds, expandedId, handleRowClick, handleBlankClick } = useTaskRowSelection();
  const reorderable = !filtering;

  // 注册 SelectionScope（按列顺序展开：每列先 Heading 再该列 Tasks）
  const selectionRows = React.useMemo<SelectionRow[]>(() => {
    const rows: SelectionRow[] = [];
    for (const col of columns) {
      if (col !== UNGROUPED) {
        const heading = headingMap.get(col);
        if (heading) {
          rows.push({ id: heading.id, kind: 'heading' });
        }
      }
      for (const id of layout.containers[col] ?? []) {
        const task = taskMap.get(id);
        if (!task || id === MAGIC_PLUS_DRAFT_ID) continue;
        rows.push({
          id: task.id,
          kind: 'task',
          completed: task.status === 'COMPLETED',
          cancelled: task.status === 'CANCELLED',
          tagIds: (task.tags ?? []).map((tag) => tag.id),
          item: task,
          sortGroup: reorderable ? col : undefined,
        });
      }
    }
    return rows;
  }, [columns, headingMap, layout, taskMap, reorderable]);

  const commitLayout = React.useCallback(
    (nextVisible: LayoutState) => {
      const full = fullLayoutRef.current;
      const toPersist = full ? mergeHiddenTasks(full, nextVisible) : nextVisible;
      setHeldLayout(nextVisible);
      reorderLayout.mutate(serializeLayout(projectId, toPersist), {
        onError: () => {
          setHeldLayout(null);
          toast.error(t('common:saveFailed'));
        },
      });
    },
    [projectId, reorderLayout, t],
  );

  const persistRef = React.useRef(commitLayout);
  persistRef.current = commitLayout;
  const rawLayoutRef = React.useRef(rawLayout);
  rawLayoutRef.current = rawLayout;

  const [pendingHeading, setPendingHeading] = React.useState<{
    headingId: string;
    taskIds: string[];
  } | null>(null);

  const createHeadingMutate = createHeading.mutate;
  const scopeActions = React.useMemo(
    () =>
      reorderable
        ? {
            reorder: (ids: string[]) =>
              persistRef.current(layoutFromRowOrder(rawLayoutRef.current, ids)),
            headingFromSelection: (taskIds: string[]) =>
              createHeadingMutate(
                { projectId, title: '' },
                {
                  onSuccess: (heading) => setPendingHeading({ headingId: heading.id, taskIds }),
                  onError: () => toast.error(t('heading:createFailed')),
                },
              ),
          }
        : undefined,
    [reorderable, createHeadingMutate, projectId, t],
  );
  useSelectionScope(selectionRows, 0, scopeActions);

  React.useEffect(() => {
    if (!pendingHeading || !headings.some((h) => h.id === pendingHeading.headingId)) return;
    setPendingHeading(null);
    persistRef.current(
      layoutWithHeadingFromTasks(
        rawLayoutRef.current,
        pendingHeading.headingId,
        pendingHeading.taskIds,
      ),
    );
    useUiInteractionStore.getState().setPendingAutoEditId(pendingHeading.headingId);
    useSelectionStore.getState().setSelection([pendingHeading.headingId]);
  }, [pendingHeading, headings]);

  const dragDisabled = filtering;

  const boardCollisionDetection = React.useCallback<CollisionDetection>((args) => {
    const activeId = String(args.active.id);
    const liveRectOf = (container: (typeof args.droppableContainers)[number]): BoardRect | undefined => {
      const node = container.node.current;
      if (node) {
        const live = getClientRect(node, { ignoreTransform: true });
        if (live.width > 0 || live.height > 0) return live;
      }
      return args.droppableRects.get(container.id);
    };

    if (activeId.startsWith('heading:')) {
      // 列横向排序只比较水平中心距（1D），避免相邻列因任务数不同导致高度差异干扰 2D 欧氏距离。
      const activeCenterX = args.collisionRect.left + args.collisionRect.width / 2;
      const collisions: Array<{
        id: string;
        data: { droppableContainer: (typeof args.droppableContainers)[number]; value: number };
      }> = [];
      for (const container of args.droppableContainers) {
        const key = String(container.id);
        if (!key.startsWith('heading:')) continue;
        const rect = liveRectOf(container);
        if (!rect) continue;
        const dist = Math.abs(rect.left + rect.width / 2 - activeCenterX);
        collisions.push({ id: key, data: { droppableContainer: container, value: dist } });
      }
      collisions.sort((a, b) => a.data.value - b.data.value);
      return collisions;
    }
    const currentLayout = draftLayoutRef.current ?? rawLayoutRef.current;
    const containerRects = new Map<ContainerId, BoardRect>();
    const taskRects = new Map<string, BoardRect>();
    const containerById = new Map<string, (typeof args.droppableContainers)[number]>();

    for (const container of args.droppableContainers) {
      const key = String(container.id);
      containerById.set(key, container);
      // 实时读取去 transform 后的视口坐标：dnd-kit 的 MeasuringFrequency.Optimized 在看板横向滚动
      // 或列内纵向滚动时不会自动重测 container:*，直接使用缓存 droppableRects 会与真实列位置错位。
      const rect = liveRectOf(container);
      if (!rect) continue;
      if (key.startsWith('container:')) {
        containerRects.set(key.slice('container:'.length), rect);
      } else if (key.startsWith('task:')) {
        taskRects.set(key.slice('task:'.length), rect);
      }
    }

    const activeTaskId = isMagicPlus(activeId)
      ? MAGIC_PLUS_DRAFT_ID
      : activeId.startsWith('task:')
        ? activeId.slice('task:'.length)
        : '';
    const point = args.pointerCoordinates ?? {
      x: args.collisionRect.left + args.collisionRect.width / 2,
      y: args.collisionRect.top + args.collisionRect.height / 2,
    };

    const hit = resolveBoardTaskCollision(
      currentLayout,
      activeTaskId,
      point,
      containerRects,
      taskRects,
    );
    lastTaskTargetRef.current = hit;
    if (!hit) return [];

    const matchedContainer = containerById.get(hit.overKey);
    return matchedContainer
      ? [{ id: hit.overKey, data: { droppableContainer: matchedContainer, value: 0 } }]
      : [];
  }, []);

  useCollapseAfterDragStart(collapsePending, () => {
    setCollapsePending(false);
    const origin = dragOriginRef.current;
    const group = dragGroupRef.current;
    if (!origin || !activeKey?.startsWith('task:') || !group || group.length <= 1) return;
    flip.capture();
    const id = activeKey.slice('task:'.length);
    const others = new Set(group.filter((item) => item !== id));
    setDraft(withoutTasks(draftLayoutRef.current ?? origin, others));
  });

  const placementEdgeFor = (
    event: DragMoveEvent | DragOverEvent | DragEndEvent,
  ): TaskPlacementEdge => {
    const overRect = event.over?.rect;
    const activeRect = event.active.rect.current.translated;
    if (!overRect || !activeRect) return 'before';
    const activeCenterY = activeRect.top + activeRect.height / 2;
    const overCenterY = overRect.top + overRect.height / 2;
    return activeCenterY > overCenterY ? 'after' : 'before';
  };

  const applyTaskPreview = (key: string, overKey: string, edge: TaskPlacementEdge) => {
    const current = draftLayoutRef.current ?? dragOriginRef.current;
    if (!current) return;
    const id = isMagicPlus(key) ? MAGIC_PLUS_DRAFT_ID : key.slice('task:'.length);
    if (overKey === taskId(id)) return;
    const placement = resolveTaskPlacement(current, overKey, edge);
    if (!placement) return;
    const next = placeTask(current, id, placement);
    if (next) {
      flip.capture();
      setDraft(next);
    }
  };

  const clearDrag = () => {
    setCollapsePending(false);
    setActiveKey(null);
    setActiveHeadingWidth(null);
    setDragGroup(null);
    dragGroupRef.current = null;
    dragOriginRef.current = null;
    lastTaskTargetRef.current = null;
    setDraft(null);
  };

  const { overlayActive, dropAnimation } = useDndSurface({
    owns: (key) => isLayoutKey(key),
    collisionDetection: boardCollisionDetection,
    autoScroll: BOARD_AUTO_SCROLL,
    keyboardCoordinates: sortableKeyboardCoordinates,
    magicPlus: !dragDisabled,
    sidebarPayload: (key): SidebarDropPayload | null => {
      if (!key.startsWith('task:')) return null;
      const id = key.slice('task:'.length);
      const group = dragGroupOf(id, orderedTaskIds(serverLayout), dragSelectionIds());
      const ids = group ?? [id];
      const dropTasks = ids
        .map((taskKey) => taskMap.get(taskKey))
        .filter((item): item is TaskResponseDto => item !== undefined);
      return dropTasks.length > 0 ? { kind: 'tasks', tasks: dropTasks } : null;
    },
    onDragStart: (event: DragStartEvent) => {
      if (dragDisabled) return;
      const key = String(event.active.id);
      const origin = cloneLayout(serverLayout);
      dragOriginRef.current = origin;
      flip.capture();
      setActiveKey(key);
      setDraft(origin);
      if (key.startsWith('task:')) {
        const id = key.slice('task:'.length);
        const group = dragGroupOf(id, orderedTaskIds(origin), dragSelectionIds());
        dragGroupRef.current = group;
        setDragGroup(group);
        if (group && group.length > 1) setCollapsePending(true);
        setActiveHeadingWidth(null);
      } else {
        dragGroupRef.current = null;
        setDragGroup(null);
        if (key.startsWith('heading:')) {
          const id = key.slice('heading:'.length);
          const colEl = flip.rootRef.current?.querySelector<HTMLElement>(
            `[data-board-column="${id}"]`,
          );
          const width = colEl?.getBoundingClientRect().width;
          setActiveHeadingWidth(width && width > 0 ? Math.round(width) : null);
        } else {
          setActiveHeadingWidth(null);
        }
      }
    },
    onDragOver: (event: DragOverEvent) => {
      if (!event.over) return;
      const key = String(event.active.id);
      const overKey = String(event.over.id);
      if (!isLayoutKey(overKey)) {
        // 指针进入看板外的落点（侧边栏 / Magic Plus Inbox）：恢复原位（保留多项拖拽收起态）。
        lastTaskTargetRef.current = null;
        const snapshot = dragOriginRef.current;
        if (!snapshot) return;
        if (isMagicPlus(key)) {
          if (!layoutsEqual(snapshot, draftLayoutRef.current ?? snapshot)) {
            flip.capture();
            setDraft(snapshot);
          }
          return;
        }
        if (key.startsWith('task:')) {
          const activeId = key.slice('task:'.length);
          const group = dragGroupRef.current;
          const origin =
            group && group.length > 1
              ? withoutTasks(snapshot, new Set(group.filter((item) => item !== activeId)))
              : snapshot;
          if (!layoutsEqual(origin, draftLayoutRef.current ?? origin)) {
            flip.capture();
            setDraft(origin);
          }
        }
        return;
      }
      if (key.startsWith('heading:')) {
        const current = draftLayoutRef.current ?? dragOriginRef.current;
        if (!current) return;
        const next = applyLayoutDrag(current, key, overKey);
        if (next) {
          flip.capture();
          setDraft(next);
        }
        return;
      }
      if (key.startsWith('task:') || isMagicPlus(key)) {
        const target = lastTaskTargetRef.current;
        if (target && target.overKey === overKey) {
          applyTaskPreview(key, target.overKey, target.edge);
        } else {
          applyTaskPreview(key, overKey, placementEdgeFor(event));
        }
      }
    },
    onDragMove: (event: DragMoveEvent) => {
      const key = String(event.active.id);
      if (!key.startsWith('task:') && !isMagicPlus(key)) return;
      const currentOverId = event.collisions?.[0]?.id ?? event.over?.id;
      if (!currentOverId || !isLayoutKey(String(currentOverId))) return;
      const target = lastTaskTargetRef.current;
      if (!target) return;
      applyTaskPreview(key, target.overKey, target.edge);
    },
    onDragEnd: (event: DragEndEvent) => {
      const key = String(event.active.id);
      const origin = dragOriginRef.current;
      const preview = draftLayoutRef.current;
      const group = dragGroupRef.current;
      flip.capture();
      clearDrag();
      if (!origin || !preview) return;

      if (isMagicPlus(key)) {
        const container = findTaskContainer(preview, MAGIC_PLUS_DRAFT_ID);
        if (!container) return;
        void magicPlus.create({ projectId }).then((created) => {
          if (!created) return;
          const replaced: LayoutState = {
            headingIds: preview.headingIds,
            containers: Object.fromEntries(
              Object.entries(preview.containers).map(([col, ids]) => [
                col,
                ids.map((item) => (item === MAGIC_PLUS_DRAFT_ID ? created.id : item)),
              ]),
            ),
          };
          commitLayout(replaced);
        });
        return;
      }

      if (key.startsWith('heading:')) {
        if (!layoutsEqual(origin, preview)) commitLayout(preview);
        return;
      }

      if (key.startsWith('task:')) {
        const id = key.slice('task:'.length);
        const finalLayout =
          group && group.length > 1 ? withDragGroup(preview, id, group) : preview;
        if (!layoutsEqual(origin, finalLayout)) commitLayout(finalLayout);
      }
    },
    onDragCancel: () => {
      flip.capture();
      clearDrag();
    },
  });

  const handleToggleComplete = React.useCallback(
    (task: TaskResponseDto) => {
      if (task.status === 'COMPLETED') {
        uncompleteTask.mutate(task.id, {
          onError: () => toast.error(t('common:saveFailed')),
        });
      } else if (task.status === 'CANCELLED') {
        uncancelTask.mutate(task.id, {
          onError: () => toast.error(t('common:saveFailed')),
        });
      } else {
        completeTask.mutate(task.id, {
          onError: () => toast.error(t('common:saveFailed')),
        });
      }
    },
    [completeTask, uncompleteTask, uncancelTask, t],
  );

  const handleAddTaskInColumn = React.useCallback(
    (colId: ContainerId) => {
      const id = crypto.randomUUID();
      useSelectionStore.getState().setSelection([id]);
      useUiInteractionStore.getState().setExpandedId(id);
      createTask.mutate(
        {
          id,
          title: '',
          projectId,
          ...(colId !== UNGROUPED ? { headingId: colId } : {}),
        },
        {
          onSuccess: (created) => {
            if (created.id !== id) {
              useSelectionStore.getState().setSelection([created.id]);
              useUiInteractionStore.getState().setExpandedId(created.id);
            }
          },
          onError: () => toast.error(t('common:saveFailed')),
        },
      );
    },
    [createTask, projectId, t],
  );

  // 注册二维键盘导航（↑/↓ 列内、←/→ 跨列）与 ⌘N 在当前选中列新建任务。
  // See ADR 2026-12-14-project-board-view.
  React.useEffect(() => {
    return registerBoardKeyboard({
      move: (direction, currentId) => navigateBoardGrid(columns, layout, currentId, direction),
      createTaskInColumn: (currentId) => {
        if (!currentId) return false;
        const col =
          columns.includes(currentId)
            ? currentId
            : (findTaskContainer(layout, currentId) ?? null);
        if (!col) return false;
        handleAddTaskInColumn(col);
        return true;
      },
    });
  }, [columns, layout, handleAddTaskInColumn]);

  const handleAddColumn = React.useCallback(() => {
    createHeading.mutate(
      { projectId, title: '' },
      {
        onSuccess: (created) => {
          useUiInteractionStore.getState().setPendingAutoEditId(created.id);
        },
        onError: () => toast.error(t('heading:createFailed')),
      },
    );
  }, [createHeading, projectId, t]);

  const activeTaskId = activeKey?.startsWith('task:') ? activeKey.slice('task:'.length) : null;
  const activeTask = activeTaskId ? taskMap.get(activeTaskId) : undefined;
  const activeHeadingId = activeKey?.startsWith('heading:')
    ? activeKey.slice('heading:'.length)
    : null;
  const activeHeading = activeHeadingId ? headingMap.get(activeHeadingId) : undefined;
  const isDraggingHeading = activeHeadingId !== null;

  if (filtering && columns.length === 0) {
    return (
      <div className="max-w-3xl px-4 md:px-6">
        <EmptyState hint={filteredEmptyHint ?? t('tag:filterEmpty')} />
      </div>
    );
  }

  return (
    <div
      ref={flip.rootRef}
      data-testid="project-board"
      {...dndListProps}
      onClick={handleBlankClick}
      className={cn(
        // 桌面端占满剩余视口高度，横向滚动条常驻视口底部；手机端单列 85vw 吸附横滑（拖拽时关闭 snap 防冲突）。
        // See ADR 2026-12-14-project-board-surface-contract.
        'flex min-h-0 flex-1 items-start gap-4 overflow-x-auto pb-4 pt-1 max-md:px-4 max-md:pb-[calc(6.5rem+var(--safe-area-bottom))] md:h-full md:overflow-y-hidden md:px-6',
        activeKey ? 'max-md:snap-none' : 'max-md:snap-x max-md:snap-mandatory',
      )}
    >
      <SortableContext items={layout.headingIds.map(headingId)} strategy={noopSortingStrategy}>
        {columns.map((colId) => {
          const taskIds = layout.containers[colId] ?? [];
          if (colId === UNGROUPED) {
            return (
              <UngroupedBoardColumn
                key={UNGROUPED}
                taskIds={taskIds}
                taskMap={taskMap}
                activeTaskId={activeTaskId}
                dragDisabled={dragDisabled}
                flipDisabled={isDraggingHeading}
                selectedIds={selectedIds}
                expandedId={expandedId}
                onRowClick={handleRowClick}
                onToggleComplete={handleToggleComplete}
                onAddTask={() => handleAddTaskInColumn(UNGROUPED)}
                addTaskPending={createTask.isPending}
              />
            );
          }
          const heading = headingMap.get(colId);
          if (!heading) return null;
          return (
            <HeadingBoardColumn
              key={heading.id}
              heading={heading}
              headingSelected={selectedIds.includes(heading.id)}
              placeholder={activeHeadingId === heading.id}
              flipColumn={isDraggingHeading}
              taskIds={taskIds}
              taskMap={taskMap}
              activeTaskId={activeTaskId}
              dragDisabled={dragDisabled}
              flipDisabled={isDraggingHeading}
              selectedIds={selectedIds}
              expandedId={expandedId}
              onRowClick={handleRowClick}
              onToggleComplete={handleToggleComplete}
              onAddTask={() => handleAddTaskInColumn(heading.id)}
              addTaskPending={createTask.isPending}
            />
          );
        })}
      </SortableContext>

      {!filtering && (
        <button
          type="button"
          disabled={createHeading.isPending}
          onClick={(e) => {
            e.stopPropagation();
            handleAddColumn();
          }}
          className="flex h-11 w-52 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-meta font-medium text-muted-foreground transition-colors duration-fast hover:border-foreground/30 hover:bg-sidebar/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-md:w-[70vw] max-md:snap-center"
        >
          <Plus className="h-4 w-4 shrink-0" />
          <span>{t('heading:add')}</span>
        </button>
      )}

      {overlayActive && (
        <DragOverlay dropAnimation={dropAnimation} className={dragOverlayWrapperClass}>
          {activeTask ? (
            <div className="relative w-[296px]">
              <DragOverlayCard>
                <TaskItem
                  task={activeTask}
                  variant="board"
                  hidePlacement
                  selectionState="idle"
                  onToggleComplete={noop}
                />
              </DragOverlayCard>
              {dragGroup && dragGroup.length > 1 && <DragCountBadge count={dragGroup.length} />}
            </div>
          ) : activeHeading ? (
            <div
              style={activeHeadingWidth ? { width: `${activeHeadingWidth}px` } : undefined}
              className={cn(
                'rounded-lg bg-sidebar p-2 shadow-popover',
                !activeHeadingWidth && 'w-[312px]',
              )}
            >
              <div className="flex min-h-8 items-center px-1.5 py-0.5">
                <span className="truncate text-section font-semibold text-foreground">
                  {activeHeading.title || t('heading:placeholder')}
                </span>
              </div>
            </div>
          ) : null}
        </DragOverlay>
      )}
    </div>
  );
}
