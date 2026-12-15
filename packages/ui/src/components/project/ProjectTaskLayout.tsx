import * as React from 'react';
import {
  closestCenter,
  DragOverlay,
  pointerWithin,
  useDroppable,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { HeadingStatus, ProjectStatus } from '@taskora/shared';
import type {
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  TaskResponseDto,
} from '@taskora/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { TaskItem } from '@/components/task/TaskItem';
import { ProjectFeedRow } from '@/components/feed/ProjectFeedRow';
import { EmptyState } from '@/components/common/EmptyState';
import {
  selectionStateOf,
  useCompleteTask,
  useCreateProjectHeading,
  useSelectionStore,
  useUiInteractionStore,
  useUncancelTask,
  useUncompleteTask,
  type SelectionRow,
} from '@taskora/api';
import { useSelectionScope } from '@taskora/api';
import { useTaskRowSelection } from '@taskora/api';
import { useReorderProjectHeadingLayout } from '@taskora/api';
import { DragOverlayCard, keyboardDragData, useDndSurface } from '../../lib/appDnd';
import { useStableCallback } from '../../lib/useStableCallback';
import {
  MAGIC_PLUS_DRAFT_ID,
  MAGIC_PLUS_HEADING_EDGE,
  MAGIC_PLUS_HEADING_ID,
  isMagicPlus,
  magicPlusDraftTask,
  useMagicPlusCreate,
} from '../../lib/magicPlus';
import type { SidebarDropPayload } from '@/components/layout/sidebarDrop';
import {
  dndListProps,
  dragGroupOf,
  dragSelectionIds,
  dragOverlayWrapperClass,
  flipId,
  noLayoutAnimation,
  noopSortingStrategy,
  useCollapseAfterDragStart,
  useFlipList,
} from '../../lib/dnd';
import { useLingeringExpanded } from '../../lib/useLingeringExpanded';
import { ProjectHeadingRow } from './ProjectHeadingRow';
import { DragCountBadge } from '@/components/common/DragCountBadge';
import {
  UNGROUPED,
  applyLayoutDrag,
  cloneLayout,
  containerId,
  filterLayout,
  findProjectContainer,
  findTaskContainer,
  headingId,
  isLayoutKey,
  layoutFromRowOrder,
  layoutWithHeadingFromTasks,
  layoutsEqual,
  mergeHiddenTasks,
  moveProjectToPlacement,
  moveTaskToPlacement,
  normalizeLayout,
  orderedTaskIds,
  placeTask,
  projectId as layoutProjectId,
  renameHeading,
  resolveProjectPlacement,
  resolveTaskPlacement,
  serializeLayout,
  splitAtTask,
  taskId,
  withDragGroup,
  withoutTasks,
  type ContainerId,
  type LayoutState,
  type TaskPlacement,
  type TaskPlacementEdge,
} from './projectLayout';

export {
  layoutFromRowOrder,
  layoutWithHeadingFromTasks,
  moveTaskToPlacement,
  placeTask,
  resolveTaskPlacement,
  splitAtTask,
  type ContainerId,
  type LayoutState,
  type TaskPlacement,
  type TaskPlacementEdge,
};

interface Props {
  projectId?: string;
  areaId?: string;
  tasks: TaskResponseDto[];
  headings: ProjectHeadingResponseDto[];
  /**
   * 区域页传入的项目列表（含未移入 Logbook 的活跃/已完成项目与稍后项目）：
   * 在未分组区及每个 Heading 下，活跃项目渲染在直属任务上方，支持跨分组拖拽与排序。
   * See ADR 2026-12-15-area-heading-projects.
   */
  projects?: ProjectResponseDto[];
  emptyHint: string | null;
  /**
   * Tag 过滤（tags-things3 issue 05）：只显示这些任务，没有可见任务与项目的
   * Heading 隐藏，拖拽停用（过滤后的布局不能整组写回）。null 表示不过滤。
   */
  visibleTaskIds?: ReadonlySet<string> | null;
  /** Tag 过滤时可见的项目 id 集合。null 表示不过滤。 */
  visibleProjectIds?: ReadonlySet<string> | null;
  /** 过滤后没有任何可见任务时的提示。 */
  filteredEmptyHint?: string;
  /**
   * Hide Later Items：不显示的稍后任务。与 Tag 过滤不同，Heading 照常显示、
   * 拖拽照常可用：写回布局时隐藏任务按原位合并回去（mergeHiddenTasks）。
   */
  hiddenTaskIds?: ReadonlySet<string> | null;
  /** 区域页稍后项目（展示在下方 LaterItemSections）：从主布局隐藏，写回时按原位合并。 */
  hiddenProjectIds?: ReadonlySet<string> | null;
  /** 同页多个列表时，该列表在键盘遍历中的先后（见 useSelectionScope）。 */
  selectionRank?: number;
}

/** Magic Plus 草稿 Heading（只用于占位渲染）。 */
function draftHeadingOf(owner: {
  projectId?: string;
  areaId?: string;
}): ProjectHeadingResponseDto {
  const now = new Date(0).toISOString();
  return {
    id: MAGIC_PLUS_HEADING_ID,
    projectId: owner.projectId ?? null,
    areaId: owner.areaId ?? null,
    title: '',
    status: HeadingStatus.ACTIVE,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

interface SortableTaskProps {
  task: TaskResponseDto;
  placeholder: boolean;
  /** 过滤视图（如 Tag 过滤）关闭拖拽：只显示部分任务时无法正确落位。 */
  dragDisabled: boolean;
  selected: boolean;
  expanded: boolean;
  onRowClick: () => void;
  onToggleComplete: () => void;
}

const noop = () => undefined;

function SortableTask({
  task,
  placeholder,
  dragDisabled,
  selected,
  expanded,
  onRowClick,
  onToggleComplete,
}: SortableTaskProps) {
  const stableRowClick = useStableCallback(onRowClick);
  const stableToggleComplete = useStableCallback(onToggleComplete);
  // 任务拖拽走实时预览：布局随指针重排、位移由 FLIP 动画承担，
  // 不叠加 dnd-kit 的排序位移与布局动画（见 lib/dnd.ts）。
  const { attributes, listeners, setNodeRef } = useSortable({
    id: taskId(task.id),
    animateLayoutChanges: noLayoutAnimation,
    // 展开态下行内是可编辑卡片，整行 listeners 会把框选文字的鼠标移动识别为拖拽，
    // 因此展开时不可拖（仍作为放置目标）。
    disabled: { draggable: expanded || dragDisabled, droppable: false },
  });
  // dnd-kit KeyboardSensor 默认把 Enter/Space 当作「开始拖拽」的启动键，
  // 而行焦点按 Enter=展开 / Space=下方新建是全局键位（ADR 2026-09-17-keymap-registry-and-selection-context）。
  // listeners 铺在整行上时，行内 Enter/Space 会先被拦截成键盘拖拽
  // （isDragging 半透明 + placeholder，且 handleDragStart 会清空
  // selection/expanded），同一事件再冒泡到 window 又触发展开，表现为
  // 「展开的行卡在拖拽态」。因此任务行不响应键盘拖拽启动：剔除
  // listeners 的 onKeyDown，并把 sortable 容器设为不可 Tab 聚焦，
  // 让焦点始终落在 roving tabindex 的行本身。指针拖拽不受影响；
  // KeyboardSensor 保留给 Heading 拖拽手柄（手柄上无键位冲突）。
  const pointerListeners = { ...listeners };
  delete pointerListeners.onKeyDown;
  return (
    <div
      ref={setNodeRef}
      data-sortable-task-id={task.id}
      {...flipId(taskId(task.id))}
      {...attributes}
      {...pointerListeners}
      tabIndex={-1}
    >
      {placeholder ? (
        // 空位：保留真实行（不可见），高度与被拖任务完全一致。
        <div
          data-testid={`task-placeholder-${task.id}`}
          className="invisible"
          aria-hidden="true"
        >
          <TaskItem task={task} selectionState="idle" onToggleComplete={noop} />
        </div>
      ) : (
        <TaskItem
          task={task}
          selectionState={expanded ? 'expanded' : selected ? 'selected' : 'idle'}
          onRowClick={stableRowClick}
          onToggleComplete={stableToggleComplete}
        />
      )}
    </div>
  );
}

interface SortableProjectProps {
  project: ProjectResponseDto;
  placeholder: boolean;
  dragDisabled: boolean;
  selectedIds: string[];
  expandedId: string | null;
}

function SortableProject({
  project,
  placeholder,
  dragDisabled,
  selectedIds,
  expandedId,
}: SortableProjectProps) {
  const { attributes, listeners, setNodeRef } = useSortable({
    id: layoutProjectId(project.id),
    animateLayoutChanges: noLayoutAnimation,
    // 尚未移入 Logbook 的已完成项目留在原位但不参与跨组拖拽。
    disabled: {
      draggable: dragDisabled || project.status !== ProjectStatus.ACTIVE,
      droppable: false,
    },
  });
  const pointerListeners = { ...listeners };
  delete pointerListeners.onKeyDown;
  return (
    <div
      ref={setNodeRef}
      data-sortable-project-id={project.id}
      {...flipId(layoutProjectId(project.id))}
      {...attributes}
      {...pointerListeners}
      tabIndex={-1}
    >
      {placeholder ? (
        <div
          data-testid={`project-placeholder-${project.id}`}
          className="invisible"
          aria-hidden="true"
        >
          <ProjectFeedRow item={project} selectionState="idle" />
        </div>
      ) : (
        <ProjectFeedRow
          item={project}
          selectionState={selectionStateOf(selectedIds, expandedId, project.id)}
        />
      )}
    </div>
  );
}

interface TaskContainerProps {
  id: ContainerId;
  projectIds?: string[];
  projectMap?: Map<string, ProjectResponseDto>;
  activeProjectId?: string | null;
  taskIds: string[];
  taskMap: Map<string, TaskResponseDto>;
  activeTaskId: string | null;
  dragDisabled: boolean;
  selectedIds: string[];
  expandedId: string | null;
  onRowClick: (id: string) => void;
  onToggleComplete: (task: TaskResponseDto) => void;
}

function TaskContainer({
  id,
  projectIds,
  projectMap,
  activeProjectId,
  taskIds,
  taskMap,
  activeTaskId,
  dragDisabled,
  selectedIds,
  expandedId,
  onRowClick,
  onToggleComplete,
}: TaskContainerProps) {
  const { setNodeRef } = useDroppable({ id: containerId(id) });
  const shownProjectIds = projectIds ?? [];
  return (
    <div ref={setNodeRef} data-task-container={id} className="min-h-10 rounded-md pb-2">
      {projectMap && shownProjectIds.length > 0 && (
        <SortableContext
          items={shownProjectIds.map(layoutProjectId)}
          strategy={noopSortingStrategy}
        >
          {/* 块内分层：项目块在上、任务块在下，仅用垂直留白分隔、不加分割线（ADR 2026-09-27-things3-visual-language）。 */}
          <div className={taskIds.length > 0 ? 'mb-1.5 flex flex-col' : 'flex flex-col'}>
            {shownProjectIds.map((pid) => {
              const project = projectMap.get(pid);
              if (!project) return null;
              return (
                <SortableProject
                  key={pid}
                  project={project}
                  placeholder={activeProjectId === pid}
                  dragDisabled={dragDisabled}
                  selectedIds={selectedIds}
                  expandedId={expandedId}
                />
              );
            })}
          </div>
        </SortableContext>
      )}
      <SortableContext items={taskIds.map(taskId)} strategy={noopSortingStrategy}>
        <div className="flex flex-col">
          {taskIds.map((tid) => {
            const task = taskMap.get(tid);
            if (!task) return null;
            return (
              <SortableTask
                key={tid}
                task={task}
                // Magic Plus 草稿在新任务建好之前始终是空位（不可点、不可勾选）。
                placeholder={activeTaskId === tid || tid === MAGIC_PLUS_DRAFT_ID}
                dragDisabled={dragDisabled}
                selected={selectedIds.includes(tid)}
                expanded={expandedId === tid}
                onRowClick={() => onRowClick(tid)}
                onToggleComplete={() => onToggleComplete(task)}
              />
            );
          })}
        </div>
      </SortableContext>
    </div>
  );
}

interface SortableHeadingBlockProps
  extends Omit<TaskContainerProps, 'id' | 'taskIds' | 'projectIds'> {
  heading: ProjectHeadingResponseDto;
  projectIds?: string[];
  taskIds: string[];
  /** Magic Plus 的草稿 Heading：只占位并以一条横线提示「在这里新建 Heading」。 */
  placeholder?: boolean;
}

function SortableHeadingBlock({
  heading,
  projectIds,
  taskIds,
  placeholder = false,
  ...taskContainerProps
}: SortableHeadingBlockProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: headingId(heading.id),
    disabled: taskContainerProps.dragDisabled,
    // Heading 只经拖拽手柄拖动，手柄上可用键盘拖拽（无全局键位冲突）。
    data: keyboardDragData,
  });
  return (
    <section
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : undefined,
      }}
      className="mt-3"
    >
      <div {...flipId(headingId(heading.id))}>
        {placeholder ? (
          <div data-testid="heading-placeholder" className="relative" aria-hidden="true">
            <div className="invisible">
              <ProjectHeadingRow heading={heading} />
            </div>
            <div className="absolute inset-x-2 bottom-1 h-0.5 rounded-full bg-primary" />
          </div>
        ) : (
          <ProjectHeadingRow
            heading={heading}
            selected={taskContainerProps.selectedIds.includes(heading.id)}
            dragHandleProps={{ ...attributes, ...listeners }}
          />
        )}
      </div>
      <TaskContainer
        {...taskContainerProps}
        id={heading.id}
        projectIds={projectIds}
        taskIds={taskIds}
      />
    </section>
  );
}

export function ProjectTaskLayout({
  projectId,
  areaId,
  tasks: sourceTasks,
  headings,
  projects: sourceProjects,
  emptyHint,
  visibleTaskIds = null,
  visibleProjectIds = null,
  filteredEmptyHint,
  hiddenTaskIds = null,
  hiddenProjectIds = null,
  selectionRank = 0,
}: Props) {
  const { t } = useTranslation();
  const headingOwner = React.useMemo(
    () => (projectId ? { projectId } : { areaId }),
    [projectId, areaId],
  );
  const unhiddenTasks = React.useMemo(
    () => (hiddenTaskIds ? sourceTasks.filter((task) => !hiddenTaskIds.has(task.id)) : sourceTasks),
    [sourceTasks, hiddenTaskIds],
  );
  const unhiddenProjects = React.useMemo(() => {
    if (sourceProjects === undefined) return undefined;
    return hiddenProjectIds
      ? sourceProjects.filter((project) => !hiddenProjectIds.has(project.id))
      : sourceProjects;
  }, [sourceProjects, hiddenProjectIds]);
  const activeLayoutProjectIds = React.useMemo(() => {
    if (sourceProjects === undefined) return undefined;
    return new Set(
      sourceProjects
        .filter((project) => project.status === ProjectStatus.ACTIVE && project.trashedAt == null)
        .map((project) => project.id),
    );
  }, [sourceProjects]);
  // 展开中的任务编辑后离开本视图（如立即模式下完成、隐藏稍后项时改为
  // Someday）时留在原位，收起后才离开；若已出现在同页其他列表（如区域页的稍后小节）则不暂留。
  const tasks = useLingeringExpanded(unhiddenTasks, taskIdOf, { unlessShownElsewhere: true });
  // 含隐藏稍后任务 / 稍后项目的全量布局：写回时把隐藏条目合并回原位。
  const fullLayoutRef = React.useRef<LayoutState | null>(null);
  fullLayoutRef.current = React.useMemo(
    () =>
      hiddenTaskIds || hiddenProjectIds
        ? normalizeLayout(sourceTasks, headings, sourceProjects)
        : null,
    [hiddenTaskIds, hiddenProjectIds, sourceTasks, headings, sourceProjects],
  );
  const serverLayout = React.useMemo(
    () => normalizeLayout(tasks, headings, unhiddenProjects),
    [tasks, headings, unhiddenProjects],
  );
  const [layout, setLayout] = React.useState(serverLayout);
  const [activeTask, setActiveTask] = React.useState<TaskResponseDto | null>(null);
  const [activeProject, setActiveProject] = React.useState<ProjectResponseDto | null>(null);
  /** Magic Plus 草稿：从开始拖动到新任务建好（或取消）期间在布局里占位。 */
  const [draftTask, setDraftTask] = React.useState<TaskResponseDto | null>(null);
  const draftPendingRef = React.useRef(false);
  /** Magic Plus 拖动中、草稿任务所在的布局（左边缘模式下实际渲染的是它切开后的样子）。 */
  const taskModeLayoutRef = React.useRef<LayoutState | null>(null);
  /** 手指在屏幕左边缘：松手新建 Heading 而不是任务。 */
  const headingModeRef = React.useRef(false);
  /** 草稿 Heading：左边缘模式中，以及松手后到新 Heading 出现在 props 之前。 */
  const [draftHeading, setDraftHeading] = React.useState<ProjectHeadingResponseDto | null>(null);
  /** Magic Plus 新建好的 Heading：等它出现在 props 里再替换草稿、写布局。 */
  const [createdHeadingId, setCreatedHeadingId] = React.useState<string | null>(null);
  const magicPlusContext = React.useMemo(
    () => (projectId ? { projectId } : areaId ? { areaId } : {}),
    [projectId, areaId],
  );
  const magicPlus = useMagicPlusCreate(magicPlusContext);
  /** 多项拖拽的整组任务 id（单项拖拽为 null）。 */
  const [dragGroup, setDragGroup] = React.useState<string[] | null>(null);
  const dragGroupRef = React.useRef<string[] | null>(null);
  /** 多项拖拽组内其余任务待收起（拖拽开始那次提交之后才收起）。 */
  const [collapsePending, setCollapsePending] = React.useState(false);
  const layoutRef = React.useRef(layout);
  const serverLayoutRef = React.useRef(serverLayout);
  const activeTaskIdRef = React.useRef<string | null>(null);
  const activeProjectIdRef = React.useRef<string | null>(null);
  const dragStartLayoutRef = React.useRef<LayoutState | null>(null);
  const pendingServerLayoutRef = React.useRef<LayoutState | null>(null);
  const keyboardTaskEdgeRef = React.useRef<TaskPlacementEdge>('before');
  const lastTaskTargetRef = React.useRef<{
    overKey: string;
    edge: TaskPlacementEdge;
  } | null>(null);
  const lastProjectTargetRef = React.useRef<{
    overKey: string;
    edge: TaskPlacementEdge;
  } | null>(null);
  serverLayoutRef.current = serverLayout;
  const taskMap = React.useMemo(() => {
    // 含隐藏的稍后任务：切换隐藏的那次渲染里布局 state 还没跟上，行要留到
    // 布局更新时再由 FLIP 播离场，不能先一步从 DOM 里消失。
    const map = new Map(sourceTasks.map((task) => [task.id, task]));
    for (const task of tasks) map.set(task.id, task);
    if (draftTask) map.set(draftTask.id, draftTask);
    return map;
  }, [sourceTasks, tasks, draftTask]);
  const projectMap = React.useMemo(() => {
    if (sourceProjects === undefined) return undefined;
    return new Map(sourceProjects.map((project) => [project.id, project]));
  }, [sourceProjects]);
  const headingMap = React.useMemo(() => {
    const map = new Map(headings.map((heading) => [heading.id, heading]));
    if (draftHeading) map.set(draftHeading.id, draftHeading);
    return map;
  }, [headings, draftHeading]);
  const { selectedIds, expandedId, handleRowClick, handleBlankClick } = useTaskRowSelection();
  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const uncancelTask = useUncancelTask();
  const saveLayout = useReorderProjectHeadingLayout();
  const filtering = visibleTaskIds !== null || visibleProjectIds !== null;
  // 注册可遍历行：ungrouped（项目 → 任务）→ 每个 Heading 后跟其项目与任务。
  const shown = React.useMemo(
    () =>
      filtering
        ? filterLayout(
            layout,
            visibleTaskIds ?? new Set(tasks.map((task) => task.id)),
            visibleProjectIds,
          )
        : layout,
    [layout, filtering, visibleTaskIds, visibleProjectIds, tasks],
  );
  // 过滤后的布局不能整组写回（同拖拽），键盘排序随之停用。
  const reorderable = !filtering;
  const selectionRows = React.useMemo(() => {
    const projectRow = (id: string, container: ContainerId): SelectionRow => {
      const project = projectMap?.get(id);
      return {
        id,
        kind: 'project',
        completed: project?.status === ProjectStatus.COMPLETED,
        tagIds: (project?.tags ?? []).map((tag) => tag.id),
        item: project,
        // ⌘↑/⌘↓ 在同一 Heading 下的项目块内重排
        sortGroup:
          reorderable && project?.status === ProjectStatus.ACTIVE
            ? `project:${container}`
            : undefined,
      };
    };
    const taskRow = (id: string, container: ContainerId): SelectionRow => {
      const task = taskMap.get(id);
      return {
        id,
        kind: 'task',
        completed: task?.status === 'COMPLETED',
        cancelled: task?.status === 'CANCELLED',
        tagIds: (task?.tags ?? []).map((tag) => tag.id),
        item: task,
        // ⌘↑/⌘↓ 在同一 Heading 下的任务块内重排
        sortGroup: reorderable ? container : undefined,
      };
    };
    const rows: SelectionRow[] = [
      ...(shown.projectContainers?.[UNGROUPED] ?? []).map((id) => projectRow(id, UNGROUPED)),
      ...(shown.containers[UNGROUPED] ?? []).map((id) => taskRow(id, UNGROUPED)),
    ];
    for (const hid of shown.headingIds) {
      rows.push({ id: hid, kind: 'heading' });
      for (const id of shown.projectContainers?.[hid] ?? []) rows.push(projectRow(id, hid));
      for (const id of shown.containers[hid] ?? []) rows.push(taskRow(id, hid));
    }
    return rows;
  }, [shown, projectMap, taskMap, reorderable]);
  // 键盘编辑经 ref 拿到本次渲染的 persist（定义在下方）。
  const persistRef = React.useRef<(next: LayoutState) => void>(() => {});
  const createHeading = useCreateProjectHeading();
  const createHeadingMutate = createHeading.mutate;
  /** ⌥⇧⌘N 新建的 Heading 及要归入的任务：等 Heading 出现在 props 里再写布局。 */
  const [pendingHeading, setPendingHeading] = React.useState<{
    headingId: string;
    taskIds: string[];
  } | null>(null);
  const scopeActions = React.useMemo(
    () =>
      reorderable
        ? {
            reorder: (ids: string[]) =>
              persistRef.current(layoutFromRowOrder(layoutRef.current, ids)),
            headingFromSelection: (taskIds: string[]) =>
              createHeadingMutate(
                { ...headingOwner, title: '' },
                {
                  onSuccess: (heading) => setPendingHeading({ headingId: heading.id, taskIds }),
                  onError: () => toast.error(t('heading:createFailed')),
                },
              ),
          }
        : undefined,
    [reorderable, createHeadingMutate, headingOwner, t],
  );
  useSelectionScope(selectionRows, selectionRank, scopeActions);
  const keyboardCoordinates = React.useCallback<KeyboardCoordinateGetter>((event, args) => {
    if (event.code === 'ArrowDown' || event.code === 'ArrowRight') {
      keyboardTaskEdgeRef.current = 'after';
    } else if (event.code === 'ArrowUp' || event.code === 'ArrowLeft') {
      keyboardTaskEdgeRef.current = 'before';
    }
    return sortableKeyboardCoordinates(event, args);
  }, []);
  const flip = useFlipList<HTMLDivElement>(layout);

  const updateRenderedLayout = React.useCallback((next: LayoutState) => {
    layoutRef.current = next;
    setLayout(next);
  }, []);

  // 多项拖拽：拖拽开始那次提交之后再收起组内其余任务，浮层才贴着手。
  useCollapseAfterDragStart(collapsePending, () => {
    setCollapsePending(false);
    const activeId = activeTaskIdRef.current;
    const group = dragGroupRef.current;
    if (!activeId || !group) return;
    flip.capture();
    const companions = new Set(group.filter((id) => id !== activeId));
    updateRenderedLayout(withoutTasks(layoutRef.current, companions));
  });

  const hidingLater = hiddenTaskIds !== null;
  const hidingLaterRef = React.useRef(hidingLater);
  const captureReveal = flip.captureReveal;
  React.useEffect(() => {
    const toggledLater = hidingLaterRef.current !== hidingLater;
    hidingLaterRef.current = hidingLater;
    if (
      activeTaskIdRef.current !== null ||
      activeProjectIdRef.current !== null ||
      draftPendingRef.current
    ) {
      pendingServerLayoutRef.current = serverLayout;
      return;
    }
    pendingServerLayoutRef.current = null;
    // Hide Later Items 切换：稍后任务按显隐节奏收起 / 揭开（DOM 此刻仍是切换前）。
    if (toggledLater && !layoutsEqual(serverLayout, layoutRef.current)) captureReveal();
    updateRenderedLayout(serverLayout);
  }, [serverLayout, hidingLater, updateRenderedLayout, captureReveal]);

  const toggleComplete = (task: TaskResponseDto) => {
    // 撤销了结（尚未移入 Logbook 的条目还在这里）：已取消 → 撤销取消
    const mutation =
      task.status === 'CANCELLED'
        ? uncancelTask
        : task.status === 'COMPLETED'
          ? uncompleteTask
          : completeTask;
    mutation.mutate(task.id, {
      onError: () => toast.error(t('common:operationFailed')),
    });
  };

  const persist = (next: LayoutState) => {
    // Freeze the server-derived layout before the mutation's optimistic cache update
    // feeds the submitted layout back through props.
    const rollbackLayout = cloneLayout(serverLayoutRef.current);
    updateRenderedLayout(next);
    const full = fullLayoutRef.current;
    const submitted = full ? mergeHiddenTasks(full, next) : next;
    saveLayout.mutate(serializeLayout(headingOwner, submitted, activeLayoutProjectIds), {
      onError: () => {
        updateRenderedLayout(rollbackLayout);
        toast.error(t('common:saveFailed'));
      },
    });
  };

  persistRef.current = persist;

  React.useEffect(() => {
    if (!pendingHeading || !headings.some((h) => h.id === pendingHeading.headingId)) return;
    setPendingHeading(null);
    persistRef.current(
      layoutWithHeadingFromTasks(
        layoutRef.current,
        pendingHeading.headingId,
        pendingHeading.taskIds,
      ),
    );
    // 同新建 Heading：Selection 移到新 Heading 并进入标题编辑。
    useUiInteractionStore.getState().setPendingAutoEditId(pendingHeading.headingId);
    useSelectionStore.getState().setSelection([pendingHeading.headingId]);
  }, [pendingHeading, headings]);

  const cleanupTaskDrag = () => {
    activeTaskIdRef.current = null;
    activeProjectIdRef.current = null;
    dragStartLayoutRef.current = null;
    pendingServerLayoutRef.current = null;
    keyboardTaskEdgeRef.current = 'before';
    lastTaskTargetRef.current = null;
    lastProjectTargetRef.current = null;
    dragGroupRef.current = null;
    setActiveTask(null);
    setActiveProject(null);
    setDragGroup(null);
    setCollapsePending(false);
  };

  const restoreTaskDrag = () => {
    const restoredLayout = pendingServerLayoutRef.current ?? dragStartLayoutRef.current;
    cleanupTaskDrag();
    if (restoredLayout) updateRenderedLayout(restoredLayout);
  };

  /** 仅认领本列表当前布局中的拖拽源与落点，避免与同页其他列表（如区域页稍后小节）的 `task:` / `project:` 键冲突。 */
  const ownLayoutKey = React.useCallback((key: string): boolean => {
    if (!isLayoutKey(key)) return false;
    if (key.startsWith('task:')) {
      const id = key.slice('task:'.length);
      if (id === MAGIC_PLUS_DRAFT_ID) return true;
      return findTaskContainer(layoutRef.current, id) !== undefined;
    }
    if (key.startsWith('project:')) {
      const id = key.slice('project:'.length);
      return findProjectContainer(layoutRef.current, id) !== undefined;
    }
    if (key.startsWith('heading:')) {
      const id = key.slice('heading:'.length);
      return id === MAGIC_PLUS_HEADING_ID || layoutRef.current.headingIds.includes(id);
    }
    if (key.startsWith('container:')) {
      const id = key.slice('container:'.length);
      return id in layoutRef.current.containers;
    }
    return false;
  }, []);

  const collisionDetection = React.useCallback<CollisionDetection>((args) => {
    const activeKey = String(args.active.id);
    if (activeKey.startsWith('heading:')) {
      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((container) => {
          const id = String(container.id);
          return id.startsWith('heading:') && ownLayoutKey(id);
        }),
      });
    }
    if (activeKey.startsWith('project:')) {
      const compatibleContainers = args.droppableContainers.filter((container) =>
        ownLayoutKey(String(container.id)),
      );
      const collisions = args.pointerCoordinates
        ? pointerWithin({ ...args, droppableContainers: compatibleContainers })
        : closestCenter({ ...args, droppableContainers: compatibleContainers });
      if (collisions.length === 0) return [];
      const collision = args.pointerCoordinates
        ? (collisions.find(({ id }) => String(id).startsWith('project:')) ??
          collisions.find(({ id }) => String(id).startsWith('task:')) ??
          collisions.find(({ id }) => String(id).startsWith('container:')) ??
          collisions.find(({ id }) => String(id).startsWith('heading:')))
        : collisions[0];
      if (!collision) return [];
      const overKey = String(collision.id);
      let edge: TaskPlacementEdge = 'before';
      if (overKey.startsWith('project:')) {
        const rect = args.droppableRects.get(collision.id);
        if (args.pointerCoordinates && rect) {
          edge = args.pointerCoordinates.y >= rect.top + rect.height / 2 ? 'after' : 'before';
        } else {
          edge = keyboardTaskEdgeRef.current;
        }
      }
      lastProjectTargetRef.current = { overKey, edge };
      return [collision];
    }
    if (!activeKey.startsWith('task:') && !isMagicPlus(activeKey)) return [];

    const compatibleContainers = args.droppableContainers.filter((container) =>
      ownLayoutKey(String(container.id)),
    );
    const collisions = args.pointerCoordinates
      ? pointerWithin({ ...args, droppableContainers: compatibleContainers })
      : closestCenter({ ...args, droppableContainers: compatibleContainers });
    if (collisions.length === 0) return [];

    const collision = args.pointerCoordinates
      ? (collisions.find(({ id }) => String(id).startsWith('task:')) ??
        collisions.find(({ id }) => String(id).startsWith('project:')) ??
        collisions.find(({ id }) => String(id).startsWith('container:')) ??
        collisions.find(({ id }) => String(id).startsWith('heading:')))
      : collisions[0];
    if (!collision) return [];

    const overKey = String(collision.id);
    let edge: TaskPlacementEdge = 'before';
    if (overKey.startsWith('task:')) {
      const rect = args.droppableRects.get(collision.id);
      if (args.pointerCoordinates && rect) {
        edge = args.pointerCoordinates.y >= rect.top + rect.height / 2 ? 'after' : 'before';
      } else {
        edge = keyboardTaskEdgeRef.current;
      }
    }
    lastTaskTargetRef.current = { overKey, edge };
    return [collision];
  }, [ownLayoutKey]);

  /** 拖拽源 dnd id → 布局里的任务 id（Magic Plus 为草稿）。 */
  const draggedTaskId = (activeKey: string) => {
    if (isMagicPlus(activeKey)) return MAGIC_PLUS_DRAFT_ID;
    return activeKey.startsWith('task:') ? activeKey.slice('task:'.length) : null;
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    const activeKey = String(active.id);
    if (isMagicPlus(activeKey)) {
      handleBlankClick();
      const draft = magicPlusDraftTask(magicPlus.context);
      dragStartLayoutRef.current = cloneLayout(layoutRef.current);
      pendingServerLayoutRef.current = null;
      activeTaskIdRef.current = draft.id;
      keyboardTaskEdgeRef.current = 'before';
      lastTaskTargetRef.current = null;
      draftPendingRef.current = true;
      taskModeLayoutRef.current = cloneLayout(layoutRef.current);
      headingModeRef.current = false;
      setDraftTask(draft);
      setActiveTask(draft);
      return;
    }
    if (activeKey.startsWith('project:')) {
      const activeId = activeKey.slice('project:'.length);
      const project = projectMap?.get(activeId);
      if (!project) return;
      handleBlankClick();
      dragStartLayoutRef.current = cloneLayout(layoutRef.current);
      pendingServerLayoutRef.current = null;
      activeProjectIdRef.current = activeId;
      keyboardTaskEdgeRef.current = 'before';
      lastProjectTargetRef.current = null;
      setActiveProject(project);
      return;
    }
    if (!activeKey.startsWith('task:')) return;
    const activeId = activeKey.slice('task:'.length);
    const task = taskMap.get(activeId);
    if (!task) return;

    const focused = document.activeElement as HTMLElement | null;
    const sortableTask = focused?.closest<HTMLElement>('[data-sortable-task-id]');
    if (sortableTask?.dataset.sortableTaskId === activeId) focused?.blur();
    const group = dragGroupOf(
      activeId,
      orderedTaskIds(layoutRef.current),
      dragSelectionIds(),
    );
    // 多项拖拽保留多选（松手后整组仍选中）；单项拖拽照旧清掉选中。
    if (!group) handleBlankClick();

    dragStartLayoutRef.current = cloneLayout(layoutRef.current);
    pendingServerLayoutRef.current = null;
    activeTaskIdRef.current = activeId;
    keyboardTaskEdgeRef.current = 'before';
    lastTaskTargetRef.current = null;
    dragGroupRef.current = group;
    setActiveTask(task);
    setDragGroup(group);
    setCollapsePending(!!group);
  };

  /** 松手时的最终布局：多项拖拽把整组放回被拖任务的位置。 */
  const withGroup = (next: LayoutState, activeId: string) => {
    const group = dragGroupRef.current;
    return group ? withDragGroup(next, activeId, group) : next;
  };

  /**
   * Magic Plus 的预览：落点总在「草稿任务」布局上算（左边缘模式下渲染的是
   * 它在草稿处切开的样子，行 id 相同，碰撞结果照样可用）。
   */
  const renderMagicPlus = (taskMode: LayoutState) => {
    taskModeLayoutRef.current = taskMode;
    const split = headingModeRef.current
      ? splitAtTask(taskMode, MAGIC_PLUS_HEADING_ID, MAGIC_PLUS_DRAFT_ID)
      : null;
    setDraftHeading(split ? draftHeadingOf(headingOwner) : null);
    flip.capture();
    updateRenderedLayout(split ?? taskMode);
  };

  const previewTaskTarget = (activeKey: string) => {
    const activeId = draggedTaskId(activeKey);
    if (!activeId || activeTaskIdRef.current !== activeId) return;
    const target = lastTaskTargetRef.current;
    if (!target) return;
    const magic = isMagicPlus(activeKey);
    const base = (magic && taskModeLayoutRef.current) || layoutRef.current;
    const placement = resolveTaskPlacement(base, target.overKey, target.edge);
    if (!placement) return;
    const next = placeTask(base, activeId, placement);
    if (!next) return;
    if (magic) {
      renderMagicPlus(next);
      return;
    }
    flip.capture();
    updateRenderedLayout(next);
  };

  const previewProjectTarget = (activeKey: string) => {
    if (!activeKey.startsWith('project:')) return;
    const activeId = activeKey.slice('project:'.length);
    if (activeProjectIdRef.current !== activeId) return;
    const target = lastProjectTargetRef.current;
    if (!target) return;
    const placement = resolveProjectPlacement(layoutRef.current, target.overKey, target.edge);
    if (!placement) return;
    const next = moveProjectToPlacement(layoutRef.current, activeId, placement);
    if (!next) return;
    flip.capture();
    updateRenderedLayout(next);
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const activeKey = String(active.id);
    const overKey = String(over.id);
    if (!ownLayoutKey(overKey)) {
      // 指针在列表外的落点上（侧边栏）：空位回到原处，不暗示列表内重排。
      lastTaskTargetRef.current = null;
      lastProjectTargetRef.current = null;
      const snapshot = dragStartLayoutRef.current;
      if (!snapshot) return;
      if (activeProjectIdRef.current !== null) {
        if (layoutsEqual(snapshot, layoutRef.current)) return;
        flip.capture();
        updateRenderedLayout(snapshot);
        return;
      }
      const activeId = activeTaskIdRef.current;
      if (!activeId) return;
      if (isMagicPlus(activeKey)) {
        renderMagicPlus(snapshot);
        return;
      }
      const group = dragGroupRef.current;
      const origin = group
        ? withoutTasks(snapshot, new Set(group.filter((id) => id !== activeId)))
        : snapshot;
      if (layoutsEqual(origin, layoutRef.current)) return;
      flip.capture();
      updateRenderedLayout(origin);
      return;
    }
    if (activeKey.startsWith('project:')) {
      if (lastProjectTargetRef.current?.overKey !== overKey) {
        lastProjectTargetRef.current = { overKey, edge: keyboardTaskEdgeRef.current };
      }
      previewProjectTarget(activeKey);
      return;
    }
    if (lastTaskTargetRef.current?.overKey !== overKey) {
      lastTaskTargetRef.current = { overKey, edge: keyboardTaskEdgeRef.current };
    }
    previewTaskTarget(activeKey);
  };

  // dnd-kit 只在 over.id 变化时触发 onDragOver；同一行内越过中线（before ↔
  // after）要靠每次指针移动重读碰撞检测记下的 edge，空位才会跟上。
  const handleDragMove = ({ active, activatorEvent, delta }: DragMoveEvent) => {
    const activeKey = String(active.id);
    if (activeKey.startsWith('project:')) {
      previewProjectTarget(activeKey);
      return;
    }
    if (isMagicPlus(activeKey) && activatorEvent && 'clientX' in activatorEvent) {
      // Magic Plus 在屏幕左边缘：落点从任务切换为 Heading。
      const x = (activatorEvent as PointerEvent).clientX + delta.x;
      const atEdge = x <= MAGIC_PLUS_HEADING_EDGE;
      if (atEdge !== headingModeRef.current) {
        headingModeRef.current = atEdge;
        if (taskModeLayoutRef.current) renderMagicPlus(taskModeLayoutRef.current);
      }
    }
    previewTaskTarget(activeKey);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const activeKey = String(active.id);
    if (isMagicPlus(activeKey)) {
      dropMagicPlus(over ? String(over.id) : null);
      return;
    }
    if (activeKey.startsWith('project:')) {
      const activeId = activeKey.slice('project:'.length);
      const snapshot = dragStartLayoutRef.current;
      if (!snapshot || activeProjectIdRef.current !== activeId) {
        cleanupTaskDrag();
        return;
      }
      if (!over) {
        const finalLayout = layoutRef.current;
        if (layoutsEqual(snapshot, finalLayout)) {
          restoreTaskDrag();
          return;
        }
        cleanupTaskDrag();
        persist(finalLayout);
        return;
      }
      const overKey = String(over.id);
      const edge =
        lastProjectTargetRef.current?.overKey === overKey
          ? lastProjectTargetRef.current.edge
          : keyboardTaskEdgeRef.current;
      const placement = resolveProjectPlacement(layoutRef.current, overKey, edge);
      if (!placement) {
        restoreTaskDrag();
        return;
      }
      const finalLayout =
        moveProjectToPlacement(layoutRef.current, activeId, placement) ?? layoutRef.current;
      if (!layoutsEqual(finalLayout, layoutRef.current)) updateRenderedLayout(finalLayout);
      if (layoutsEqual(snapshot, finalLayout)) {
        restoreTaskDrag();
        return;
      }
      cleanupTaskDrag();
      persist(finalLayout);
      return;
    }
    if (activeKey.startsWith('task:')) {
      const activeId = activeKey.slice('task:'.length);
      const snapshot = dragStartLayoutRef.current;
      if (!snapshot || activeTaskIdRef.current !== activeId) {
        cleanupTaskDrag();
        return;
      }
      if (!over) {
        const finalLayout = withGroup(layoutRef.current, activeId);
        if (layoutsEqual(snapshot, finalLayout)) {
          restoreTaskDrag();
          return;
        }
        cleanupTaskDrag();
        persist(finalLayout);
        return;
      }

      const overKey = String(over.id);
      const edge =
        lastTaskTargetRef.current?.overKey === overKey
          ? lastTaskTargetRef.current.edge
          : keyboardTaskEdgeRef.current;
      const placement = resolveTaskPlacement(layoutRef.current, overKey, edge);
      if (!placement) {
        restoreTaskDrag();
        return;
      }

      const finalLayout = withGroup(
        moveTaskToPlacement(layoutRef.current, activeId, placement) ?? layoutRef.current,
        activeId,
      );
      if (!layoutsEqual(finalLayout, layoutRef.current)) updateRenderedLayout(finalLayout);
      const changed = !layoutsEqual(snapshot, finalLayout);
      if (!changed) {
        restoreTaskDrag();
        return;
      }
      cleanupTaskDrag();
      persist(finalLayout);
      return;
    }

    if (!over) return;
    const next = applyLayoutDrag(layoutRef.current, activeKey, String(over.id));
    if (next) persist(next);
  };

  const handleDragCancel = () => {
    if (activeTaskIdRef.current !== null || activeProjectIdRef.current !== null) restoreTaskDrag();
    clearDraft();
  };

  const clearDraft = () => {
    draftPendingRef.current = false;
    taskModeLayoutRef.current = null;
    headingModeRef.current = false;
    setDraftTask(null);
    setDraftHeading(null);
  };

  /**
   * Magic Plus 松手：落点同任务拖拽（无 Heading 区 / 某 Heading 下的位置）。
   * 先以含草稿的布局占位，新任务建好后替换草稿并整份写回布局（Heading
   * 归属随布局写入）；左边缘模式则在草稿处切开所在组、新建 Heading。
   * 没落在任何落点即取消。
   */
  const dropMagicPlus = (overKey: string | null) => {
    const base = taskModeLayoutRef.current ?? layoutRef.current;
    const edge =
      overKey !== null && lastTaskTargetRef.current?.overKey === overKey
        ? lastTaskTargetRef.current.edge
        : 'before';
    const placement =
      overKey !== null && ownLayoutKey(overKey) ? resolveTaskPlacement(base, overKey, edge) : null;
    const placed = placement
      ? (placeTask(base, MAGIC_PLUS_DRAFT_ID, placement) ?? base)
      : base;
    if (!findTaskContainer(placed, MAGIC_PLUS_DRAFT_ID)) {
      restoreTaskDrag();
      clearDraft();
      return;
    }
    const fallback = dragStartLayoutRef.current;
    const restore = () => {
      const latest = pendingServerLayoutRef.current;
      pendingServerLayoutRef.current = null;
      clearDraft();
      updateRenderedLayout(latest ?? fallback ?? serverLayoutRef.current);
    };
    activeTaskIdRef.current = null;
    dragStartLayoutRef.current = null;
    lastTaskTargetRef.current = null;
    setActiveTask(null);

    if (headingModeRef.current) {
      const split = splitAtTask(placed, MAGIC_PLUS_HEADING_ID, MAGIC_PLUS_DRAFT_ID);
      if (!split) return restore();
      setDraftTask(null);
      setDraftHeading(draftHeadingOf(headingOwner));
      updateRenderedLayout(split);
      createHeadingMutate(
        { ...headingOwner, title: '' },
        {
          onSuccess: (heading) => setCreatedHeadingId(heading.id),
          onError: () => {
            restore();
            toast.error(t('heading:createFailed'));
          },
        },
      );
      return;
    }

    updateRenderedLayout(placed);
    void magicPlus.create().then((created) => {
      if (!created) return restore();
      pendingServerLayoutRef.current = null;
      clearDraft();
      const replace = (ids: string[]) =>
        ids.map((id) => (id === MAGIC_PLUS_DRAFT_ID ? created.id : id));
      const current = layoutRef.current;
      persist({
        ...current,
        containers: Object.fromEntries(
          Object.entries(current.containers).map(([id, ids]) => [id, replace(ids)]),
        ),
      });
    });
  };

  // Magic Plus 新建的 Heading 出现在 props 里之后：草稿换成它、整份写回布局，
  // 并同新建 Heading 一样进入标题编辑。
  React.useEffect(() => {
    if (!createdHeadingId || !headings.some((h) => h.id === createdHeadingId)) return;
    setCreatedHeadingId(null);
    pendingServerLayoutRef.current = null;
    const next = renameHeading(layoutRef.current, MAGIC_PLUS_HEADING_ID, createdHeadingId);
    clearDraft();
    persistRef.current(next);
    useUiInteractionStore.getState().setPendingAutoEditId(createdHeadingId);
    useSelectionStore.getState().setSelection([createdHeadingId]);
  }, [createdHeadingId, headings]);

  /** 拖到侧边栏的载荷：被拖项目或被拖任务（多选时为整组，按显示顺序）。 */
  const sidebarPayload = (activeKey: string): SidebarDropPayload | null => {
    if (activeKey.startsWith('project:')) {
      const project = projectMap?.get(activeKey.slice('project:'.length));
      return project ? { kind: 'project', project } : null;
    }
    if (!activeKey.startsWith('task:')) return null;
    const ids = dragGroupRef.current ?? [activeKey.slice('task:'.length)];
    const tasks = ids.flatMap((id) => taskMap.get(id) ?? []);
    return tasks.length > 0 ? { kind: 'tasks', tasks } : null;
  };

  // 共享拖拽上下文里的一个 surface（ADR 2026-10-07-single-app-level-dnd-context）。
  const surface = useDndSurface({
    owns: ownLayoutKey,
    // 过滤视图不能整份写回布局（同拖拽），不接收 Magic Plus。
    magicPlus: !filtering,
    collisionDetection,
    keyboardCoordinates,
    sidebarPayload,
    onDragStart: handleDragStart,
    onDragMove: handleDragMove,
    onDragOver: handleDragOver,
    onDragEnd: handleDragEnd,
    onDragCancel: handleDragCancel,
  });

  const commonContainerProps = {
    projectMap,
    activeProjectId: activeProject?.id ?? null,
    taskMap,
    activeTaskId: activeTask?.id ?? null,
    dragDisabled: filtering,
    selectedIds,
    expandedId,
    onRowClick: handleRowClick,
    onToggleComplete: toggleComplete,
  };
  // 含 Magic Plus 草稿：空项目 / 区域里拖动时也渲染投放面。稍后项全部隐藏时同空态。
  const hasContent =
    tasks.length > 0 ||
    (unhiddenProjects?.length ?? 0) > 0 ||
    draftTask !== null ||
    headings.length > 0;
  const filteredEmpty =
    filtering &&
    Object.values(shown.containers).every((ids) => ids.length === 0) &&
    Object.values(shown.projectContainers ?? {}).every((ids) => ids.length === 0);

  return (
    <div
      ref={flip.rootRef}
      {...dndListProps}
      className="flex flex-col"
      onClick={handleBlankClick}
    >
      {!hasContent || filteredEmpty ? (
        (filteredEmpty ? (filteredEmptyHint ?? emptyHint) : emptyHint) ? (
          <EmptyState hint={(filteredEmpty ? (filteredEmptyHint ?? emptyHint) : emptyHint)!} />
        ) : null
      ) : (
        <>
          <TaskContainer
            {...commonContainerProps}
            id={UNGROUPED}
            projectIds={shown.projectContainers?.[UNGROUPED]}
            taskIds={shown.containers[UNGROUPED] ?? []}
          />
          <SortableContext
            items={shown.headingIds.map(headingId)}
            strategy={verticalListSortingStrategy}
          >
            {shown.headingIds.map((id) => {
              const heading = headingMap.get(id);
              if (!heading) return null;
              return (
                <SortableHeadingBlock
                  key={id}
                  {...commonContainerProps}
                  heading={heading}
                  projectIds={shown.projectContainers?.[id]}
                  taskIds={shown.containers[id] ?? []}
                  placeholder={id === MAGIC_PLUS_HEADING_ID}
                />
              );
            })}
          </SortableContext>
          {surface.overlayActive && (
            <DragOverlay className={dragOverlayWrapperClass} dropAnimation={surface.dropAnimation}>
              {activeTask ? (
                <DragOverlayCard className="relative bg-card">
                  <TaskItem
                    task={activeTask}
                    selectionState="idle"
                    onToggleComplete={() => undefined}
                  />
                  <DragCountBadge count={dragGroup?.length ?? 0} />
                </DragOverlayCard>
              ) : activeProject ? (
                <DragOverlayCard className="bg-card">
                  <ProjectFeedRow item={activeProject} selectionState="idle" />
                </DragOverlayCard>
              ) : null}
            </DragOverlay>
          )}
        </>
      )}
    </div>
  );
}

export { applyLayoutDrag, filterLayout, mergeHiddenTasks, normalizeLayout, serializeLayout };

function taskIdOf(task: TaskResponseDto) {
  return task.id;
}
