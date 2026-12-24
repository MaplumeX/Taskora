import {
  useCalendarDay,
  useCalendarEvents,
  todayDateKey,
  laterMonthDateRange,
  upcomingDateRange,
  useEffectiveTags,
  useFeedQuery,
  useProjectsQuery,
  useAreasQuery,
  useTaskRowSelection,
  useRepeatPreviews,
  fromInputDateValue,
  i18n,
  toDateKey,
  useUpdateTask,
  useReorderFeed,
  useMultiSelectStore,
  usePageTaskContext,
} from '@taskora/api';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DragOverlay,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';

import { type FeedItem, Start, type TaskFeedItem } from '@taskora/shared';
import type { RepeatPreview } from '@taskora/api';

import { FeedItemRow } from '@/components/feed/FeedItemRow';
import { UpcomingDropZone, UpcomingGroupHeader } from '@/components/feed/UpcomingDragTargets';
import {
  feedKey,
  moveUpcomingTask,
  upcomingGroups,
  type UpcomingDragTarget,
  type UpcomingGroup,
} from '@/components/feed/upcomingDragLayout';
import { SortableFeedRow } from '@/components/feed/SortableFeedRow';
import { RepeatPreviewRow } from '@/components/task/RepeatPreviewRow';
import { CalendarEventList } from '@/components/calendar/CalendarEventRow';
import { DragCountBadge } from '@/components/common/DragCountBadge';
import {
  selectionStateOf,
  useCompleteTask,
  useSelectionScope,
  useUncancelTask,
  useUncompleteTask,
} from '@taskora/api';
import {
  buildUpcomingLayout,
  type DayCalendarEvent,
  type UpcomingDay,
  type UpcomingLaterMonth,
} from '@taskora/api';
import { toast } from 'sonner';
import { PageHeading } from '@/components/layout/PageHeading';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { DragOverlayCard, useDndSurface } from '../lib/appDnd';
import {
  MAGIC_PLUS_DRAFT_ID,
  isMagicPlus,
  magicPlusDraftFeedItem,
  useMagicPlusCreate,
} from '../lib/magicPlus';
import type { SidebarDropPayload } from '@/components/layout/sidebarDrop';
import {
  dndListProps,
  dragGroupOf,
  dragSelectionIds,
  dragOverlayWrapperClass,
  expandDragGroup,
  useCollapseAfterDragStart,
  useFlipList,
  useHeldValue,
} from '../lib/dnd';
import { useLingeringExpanded } from '../lib/useLingeringExpanded';

interface ScheduleDrag {
  /** 拖拽源的 dnd id：任务行为 task:<id>，Magic Plus 为 MAGIC_PLUS_ID。 */
  activeKey: string;
  origin: TaskFeedItem;
  originGroup: string;
  items: FeedItem[];
  startItems: FeedItem[];
  /** 多项拖拽：整组任务的原所在组（按显示顺序，含被拖任务）；单项拖拽为 null。 */
  group: Array<{ item: TaskFeedItem; groupId: string }> | null;
  /** 组内其余行是否已收起（拖拽开始那次提交之后才收起）。 */
  collapsed: boolean;
}

/** 本页的拖拽源与落点（共享拖拽上下文里按 id 前缀认领，ADR 2026-10-07-single-app-level-dnd-context）。 */
function isUpcomingKey(key: string) {
  return key.startsWith('task:') || key.startsWith('header:') || key.startsWith('container:');
}

/**
 * 复用的日期格式器：构造 Intl.DateTimeFormat 很贵，而拖拽中每次换位都会
 * 重渲染所有分组标题。
 */
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(options: Intl.DateTimeFormatOptions) {
  const key = `${i18n.language}|${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(i18n.language, options);
    dateFormats.set(key, format);
  }
  return format;
}

function scheduleSignature(items: FeedItem[]) {
  return items.map((item) => `${feedKey(item)}@${item.scheduledDate}`).join('|');
}

export default function Upcoming() {
  const calendarDay = useCalendarDay();
  const { t } = useTranslation();
  const { data: allItems = [], isLoading, isError } = useFeedQuery('upcoming');
  const effectiveTags = useEffectiveTags();
  const {
    visible: filteredItems,
    filtering,
    bar,
  } = useTagFilter(allItems, effectiveTags.ofFeedItem);
  // 展开中的任务改到今天 / Someday、或改到另一个未来日期时留在原日期原位，
  // 收起后才离开 / 移到新日期。
  const lingeringItems = useLingeringExpanded(filteredItems, feedItemIdOf, {
    stays: sameScheduledDate,
  });
  // 松手立即移到目标分组，等更新 hook 的乐观数据追上，避免闪回原日期。
  const [shownItems, holdItems] = useHeldValue(lingeringItems, scheduleSignature);
  const [drag, setDrag] = useState<ScheduleDrag | null>(null);
  const dragRef = useRef<ScheduleDrag | null>(null);
  const lastTargetRef = useRef<UpcomingDragTarget | null>(null);
  const dragMotionRef = useRef<{
    id: string;
    top: number;
    direction: 'up' | 'down' | null;
  } | null>(null);
  const items = drag?.items ?? shownItems;
  const { data: projects = [] } = useProjectsQuery();
  const { data: areas = [] } = useAreasQuery();
  const previews = useRepeatPreviews();
  // 日历订阅的日程（ADR 2026-10-10-calendar-subscriptions-fetched-by-hub）：覆盖本周与之后的月份分组，与 Today 共用查询区间
  const eventRange = useMemo(() => upcomingDateRange(todayDateKey()), [calendarDay]);
  const eventsByDay = useCalendarEvents(eventRange.from, eventRange.to);
  /** 月份分组内的日程：按日期排，跨天日程只在区间内的首日出现一次。 */
  const monthEvents = (month: UpcomingLaterMonth): DayCalendarEvent[] => {
    const { from, to } = laterMonthDateRange(month);
    const seen = new Set<string>();
    const out: DayCalendarEvent[] = [];
    // 只看有日程的日期（键为 YYYY-MM-DD，按字符串比较即按日期）：每次渲染都
    // 走到这里，逐日推进的日期运算（Temporal）在手机上是拖拽掉帧的来源之一。
    const days = [...eventsByDay.keys()].filter((day) => day >= from && day <= to).sort();
    for (const day of days) {
      for (const entry of eventsByDay.get(day) ?? []) {
        if (seen.has(entry.event.id)) continue;
        seen.add(entry.event.id);
        out.push(entry);
      }
    }
    return out;
  };
  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const uncancelTask = useUncancelTask();
  const updateTask = useUpdateTask();
  const reorderFeed = useReorderFeed();
  const magicPlus = useMagicPlusCreate(usePageTaskContext());
  const { selectedIds, expandedId, handleRowClick, handleBlankClick } = useTaskRowSelection();
  const multiSelectActive = useMultiSelectStore((s) => s.active);

  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p.title])),
    [projects],
  );
  const areaMap = useMemo(() => Object.fromEntries(areas.map((a) => [a.id, a.title])), [areas]);

  // 过滤时不显示下次预告（预告不是条目，没有 Tag）
  const layout = useMemo(
    () => buildUpcomingLayout(items, new Date(), filtering ? [] : previews),
    [items, previews, filtering, calendarDay],
  );
  const groups = useMemo(() => upcomingGroups(layout), [layout]);
  const validDropIds = useMemo(
    () =>
      new Set(
        groups.flatMap((group) => [
          `header:${group.id}`,
          `container:${group.id}`,
          ...group.items.filter((item) => item.type === 'task').map(feedKey),
        ]),
      ),
    [groups],
  );
  const flip = useFlipList<HTMLDivElement>(groups);

  // 多项拖拽：拖拽开始那次提交之后再收起组内其余行，浮层才贴着手。
  useCollapseAfterDragStart(!!drag && !drag.collapsed, () => {
    const current = dragRef.current;
    if (!current || current.collapsed) return;
    const companions = new Set(
      (current.group ?? []).flatMap(({ item }) => (item.id === current.origin.id ? [] : [item.id])),
    );
    flip.capture();
    updateDrag({
      ...current,
      collapsed: true,
      items: current.items.filter((entry) => entry.type !== 'task' || !companions.has(entry.id)),
    });
  });

  const collisionDetection = useCallback<CollisionDetection>(
    (args) => {
      const magic = isMagicPlus(String(args.active.id));
      if ((!String(args.active.id).startsWith('task:') && !magic) || !args.pointerCoordinates) {
        return [];
      }
      // Magic Plus 的空位行即草稿任务；浮层是圆形按钮，落位直接跟手指。
      const activeKey = magic ? `task:${MAGIC_PLUS_DRAFT_ID}` : String(args.active.id);
      let placementY = args.pointerCoordinates.y;
      if (args.collisionRect && !magic) {
        const previous = dragMotionRef.current?.id === activeKey ? dragMotionRef.current : null;
        const initialTop = args.active.rect.current.initial?.top ?? args.collisionRect.top;
        const change = args.collisionRect.top - (previous?.top ?? initialTop);
        const direction =
          change < -0.5 ? 'up' : change > 0.5 ? 'down' : (previous?.direction ?? null);
        dragMotionRef.current = { id: activeKey, top: args.collisionRect.top, direction };
        // 跟随任务朝移动方向的边缘，让位不受抓取位置影响；布局重测时
        // 保留方向，避免静止的指针在上沿、中心之间切换导致占位跳动。
        placementY =
          direction === 'up'
            ? args.collisionRect.top
            : direction === 'down'
              ? args.collisionRect.bottom
              : args.collisionRect.top + args.collisionRect.height / 2;
      }
      const containers = args.droppableContainers.filter((container) =>
        validDropIds.has(String(container.id)),
      );
      // 默认测量会消除 transform；FLIP 动画中的标题/任务要按屏幕上
      // 当前可见的位置命中，不能用动画结束后的布局位置。
      const visibleRects = new Map(args.droppableRects);
      for (const container of containers) {
        const rect = container.node?.current?.getBoundingClientRect();
        if (rect && rect.height > 0 && rect.width > 0) visibleRects.set(container.id, rect);
      }
      const collisions = pointerWithin({
        ...args,
        pointerCoordinates: { ...args.pointerCoordinates, y: placementY },
        droppableContainers: containers,
        droppableRects: visibleRects,
      });
      // 和侧边栏一致：行 > 分组头 > 容器空白；行的中线决定前后插入。
      const collision =
        collisions.find(({ id }) => String(id).startsWith('task:')) ??
        collisions.find(({ id }) => String(id).startsWith('header:')) ??
        collisions.find(({ id }) => String(id).startsWith('container:'));
      if (!collision) return [];
      let overKey = String(collision.id);
      // 容器也含标题/行之间的小空隙：按相邻行的中线落位，不能一碰到
      // 组内空白就跳到末尾。只有所有行下方的空白才对应组尾。
      if (overKey.startsWith('container:')) {
        const group = groups.find((group) => `container:${group.id}` === overKey);
        const rowRects = (group?.items ?? []).flatMap((item) => {
          const id = feedKey(item);
          const rect = visibleRects.get(id);
          return item.type === 'task' && id !== activeKey && rect ? [{ id, rect }] : [];
        });
        const nextRow = rowRects.find(({ rect }) => placementY < rect.top + rect.height / 2);
        const anchor = nextRow ?? rowRects[rowRects.length - 1];
        if (anchor) overKey = anchor.id;
      }
      const rect = visibleRects.get(overKey);
      const edge =
        overKey.startsWith('task:') && rect && placementY >= rect.top + rect.height / 2
          ? 'after'
          : 'before';
      lastTargetRef.current = { overKey, edge };
      return [{ ...collision, id: overKey }];
    },
    [groups, validDropIds],
  );

  const updateDrag = (next: ScheduleDrag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    if (isMagicPlus(String(active.id))) {
      if (multiSelectActive) return;
      handleBlankClick();
      lastTargetRef.current = null;
      dragMotionRef.current = null;
      updateDrag({
        activeKey: String(active.id),
        origin: magicPlusDraftFeedItem(magicPlus.context),
        // 来源组不存在：落在哪一组就取哪一组的日期。
        originGroup: MAGIC_PLUS_DRAFT_ID,
        items,
        startItems: items,
        group: null,
        collapsed: true,
      });
      return;
    }
    const item = items.find(
      (item): item is TaskFeedItem => item.type === 'task' && `task:${item.id}` === active.id,
    );
    if (!item || expandedId === item.id || multiSelectActive) return;
    const originGroup = groups.find((group) =>
      group.items.some((entry) => feedKey(entry) === feedKey(item)),
    )?.id;
    if (!originGroup) return;
    const focused = document.activeElement as HTMLElement | null;
    if (
      focused?.closest('[data-sortable-task-id]')?.getAttribute('data-sortable-task-id') === item.id
    )
      focused.blur();
    // 显示顺序的任务及其所在组。
    const shownTasks = groups.flatMap((group) =>
      group.items.flatMap((entry) =>
        entry.type === 'task' ? [{ item: entry, groupId: group.id }] : [],
      ),
    );
    const groupIds = dragGroupOf(
      item.id,
      shownTasks.map((entry) => entry.item.id),
      dragSelectionIds(),
    );
    // 多项拖拽保留多选（松手后整组仍选中）；单项拖拽照旧清掉选中。
    if (!groupIds) handleBlankClick();
    const group = groupIds ? shownTasks.filter((entry) => groupIds.includes(entry.item.id)) : null;
    lastTargetRef.current = null;
    dragMotionRef.current = null;
    updateDrag({
      activeKey: feedKey(item),
      origin: item,
      originGroup,
      items,
      startItems: items,
      group,
      collapsed: !group,
    });
  };

  // 落点每次手指移动都要重算，分组只在行变化时才重建（建布局含时区换算）。
  const dragGroupsRef = useRef<{ items: FeedItem[]; groups: UpcomingGroup[] } | null>(null);
  const dragGroupsOf = (dragItems: FeedItem[]) => {
    if (dragGroupsRef.current?.items !== dragItems) {
      dragGroupsRef.current = {
        items: dragItems,
        groups: upcomingGroups(buildUpcomingLayout(dragItems, new Date())),
      };
    }
    return dragGroupsRef.current.groups;
  };

  const applyTarget = (current: ScheduleDrag, target: UpcomingDragTarget | null): FeedItem[] => {
    if (!target) return current.items;
    return (
      moveUpcomingTask(
        current.items,
        dragGroupsOf(current.items),
        { item: current.origin, groupId: current.originGroup },
        target,
      ) ?? current.items
    );
  };

  const previewTarget = (activeKey: string) => {
    const current = dragRef.current;
    if (!current || activeKey !== current.activeKey) return;
    const next = applyTarget(current, lastTargetRef.current);
    if (next === current.items) return;
    flip.capture();
    updateDrag({ ...current, items: next });
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const overKey = String(over.id);
    if (!isUpcomingKey(overKey)) {
      // 指针在列表外的落点上（侧边栏）：空位回到原处，不暗示改期。
      lastTargetRef.current = null;
      const current = dragRef.current;
      if (!current) return;
      const companions = new Set(
        current.collapsed
          ? (current.group ?? []).flatMap(({ item }) =>
              item.id === current.origin.id ? [] : [item.id],
            )
          : [],
      );
      const origin = current.startItems.filter(
        (entry) => entry.type !== 'task' || !companions.has(entry.id),
      );
      if (origin.map(feedKey).join('|') === current.items.map(feedKey).join('|')) return;
      flip.capture();
      updateDrag({ ...current, items: origin });
      return;
    }
    if (lastTargetRef.current?.overKey !== overKey) {
      lastTargetRef.current = { overKey, edge: 'before' };
    }
    previewTarget(String(active.id));
  };

  // over.id 不变时也读取中线，和侧边栏一样按每次指针移动实时让位。
  const handleDragMove = ({ active }: DragMoveEvent) => previewTarget(String(active.id));

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const current = dragRef.current;
    const target: UpcomingDragTarget | null = over
      ? {
          overKey: String(over.id),
          edge:
            lastTargetRef.current?.overKey === String(over.id)
              ? lastTargetRef.current.edge
              : 'before',
        }
      : null;
    const droppedItems = current ? applyTarget(current, target) : null;
    lastTargetRef.current = null;
    dragMotionRef.current = null;
    flip.capture();
    updateDrag(null);
    if (!current || !droppedItems || String(active.id) !== current.activeKey) return;
    if (isMagicPlus(current.activeKey)) {
      dropMagicPlus(droppedItems);
      return;
    }
    const item = droppedItems.find((item) => feedKey(item) === feedKey(current.origin));
    if (!item?.scheduledDate || !current.origin.scheduledDate) return;
    const finalItems = current.group
      ? withScheduleDragGroup(droppedItems, item as TaskFeedItem, current.group)
      : droppedItems;
    // 改了日期的任务（多项拖拽时组内每一项各自比较）。
    const startDates = new Map(
      current.startItems.map((entry) => [feedKey(entry), entry.scheduledDate]),
    );
    const dated = (current.group?.map(({ item }) => item) ?? [current.origin]).flatMap((task) => {
      const placed = finalItems.find((entry) => feedKey(entry) === feedKey(task));
      const startDate = startDates.get(feedKey(task));
      return placed?.scheduledDate &&
        startDate &&
        toDateKey(placed.scheduledDate) !== toDateKey(startDate)
        ? [{ id: task.id, scheduledDate: toDateKey(placed.scheduledDate) }]
        : [];
    });
    const orderChanged =
      finalItems.map(feedKey).join('|') !== current.startItems.map(feedKey).join('|');
    if (dated.length === 0 && !orderChanged) return;
    holdItems(finalItems);
    let failed = false;
    const onError = () => {
      if (failed) return;
      failed = true;
      holdItems(filteredItems);
      toast.error(t('common:operationFailed'));
    };
    const reorder = () => {
      if (orderChanged)
        reorderFeed.mutate(
          finalItems.map(({ type, id }) => ({ type, id })),
          { onError },
        );
    };
    // 日期都写完再写顺序（Position 按新日期所在的组排）。
    let pending = dated.length;
    for (const { id, scheduledDate } of dated) {
      updateTask.mutate(
        { id, data: { start: Start.ANYTIME, scheduledDate } },
        {
          onError,
          onSuccess: () => {
            pending -= 1;
            if (pending === 0 && !failed) reorder();
          },
        },
      );
    }
    if (dated.length === 0) reorder();
  };

  const handleDragCancel = () => {
    lastTargetRef.current = null;
    dragMotionRef.current = null;
    flip.capture();
    updateDrag(null);
  };

  /**
   * Magic Plus 松手：草稿所在组的日期即新任务的计划日期；先以含草稿的结果
   * 占位，新建后换成新任务并写回显示顺序。没落在任何一组即取消。
   */
  const dropMagicPlus = (droppedItems: FeedItem[]) => {
    const draft = droppedItems.find(
      (entry) => entry.type === 'task' && entry.id === MAGIC_PLUS_DRAFT_ID,
    );
    if (!draft?.scheduledDate) return;
    holdItems(droppedItems);
    void magicPlus
      .create({ start: Start.ANYTIME, scheduledDate: toDateKey(draft.scheduledDate) })
      .then((created) => {
        if (!created) {
          holdItems(filteredItems);
          return;
        }
        const createdItem: TaskFeedItem = { ...created, type: 'task', tags: created.tags ?? [] };
        const finalItems = droppedItems.map((entry) => (entry === draft ? createdItem : entry));
        holdItems(finalItems);
        reorderFeed.mutate(finalItems.map(({ type, id }) => ({ type, id })));
      });
  };

  /** 拖到侧边栏的载荷：被拖任务，多选时为整组（按显示顺序，拖拽开始时的原样）。 */
  const sidebarPayload = (activeKey: string): SidebarDropPayload | null => {
    if (isMagicPlus(activeKey)) return null;
    const current = dragRef.current;
    if (current) {
      if (activeKey !== current.activeKey) return null;
      return { kind: 'tasks', tasks: current.group?.map(({ item }) => item) ?? [current.origin] };
    }
    const item = items.find(
      (entry): entry is TaskFeedItem => entry.type === 'task' && `task:${entry.id}` === activeKey,
    );
    if (!item || expandedId === item.id || multiSelectActive) return null;
    return { kind: 'tasks', tasks: [item] };
  };

  // 共享拖拽上下文里的一个 surface（ADR 2026-10-07-single-app-level-dnd-context）。
  const surface = useDndSurface({
    owns: isUpcomingKey,
    magicPlus: true,
    collisionDetection,
    sidebarPayload,
    onDragStart: handleDragStart,
    onDragMove: handleDragMove,
    onDragOver: handleDragOver,
    onDragEnd: handleDragEnd,
    onDragCancel: handleDragCancel,
  });

  // 注册可遍历行（按渲染顺序：本周每天，之后各月）。⌘↑/⌘↓ 只在同一天内重排。
  const rows = useMemo(
    () =>
      groups
        .flatMap((group) => group.items)
        .map((item) => ({
          id: item.id,
          kind: item.type === 'task' ? ('task' as const) : ('project' as const),
          completed: item.type === 'task' ? item.status === 'COMPLETED' : false,
          cancelled: item.type === 'task' ? item.status === 'CANCELLED' : false,
          tagIds: item.tags.map((tag) => tag.id),
          item,
          sortGroup: item.scheduledDate ? toDateKey(item.scheduledDate) : undefined,
        })),
    [groups],
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const reorderFeedMutate = reorderFeed.mutate;
  const scopeActions = useMemo(
    () => ({
      reorder: (ids: string[]) => {
        const kindById = new Map(rowsRef.current.map((row) => [row.id, row.kind]));
        reorderFeedMutate(
          ids.map((id) => ({ type: kindById.get(id) ?? 'task', id })),
          {
            onError: () => toast.error(t('common:operationFailed')),
          },
        );
      },
    }),
    [reorderFeedMutate, t],
  );
  useSelectionScope(rows, 0, scopeActions);

  const toggleComplete = (item: FeedItem) => {
    if (item.type !== 'task') return;
    // 撤销了结（尚未移入 Logbook 的条目还在这里）：已取消 → 撤销取消
    if (item.status === 'CANCELLED') uncancelTask.mutate(item.id);
    else if (item.status === 'COMPLETED') uncompleteTask.mutate(item.id);
    else completeTask.mutate(item.id, { onError: () => toast.error(t('common:operationFailed')) });
  };

  // 本周按天分组时日期已在标题里，行上不再显示；月份分组只到月，行上补计划日期 chip。
  const renderItem = (item: FeedItem, showScheduledBadge = false, overlay = false) => {
    const isTask = item.type === 'task';
    const taskItem = item as { projectId: string | null; areaId: string | null };
    const selectionState =
      isTask && !overlay ? selectionStateOf(selectedIds, expandedId, item.id) : 'idle';
    return (
      <FeedItemRow
        key={item.id}
        item={item}
        projectTitle={isTask && taskItem.projectId ? projectMap[taskItem.projectId] : undefined}
        areaTitle={isTask && taskItem.areaId ? areaMap[taskItem.areaId] : undefined}
        selectionState={selectionState}
        // 只有列表里的任务行可交互；项目行与浮层不传回调，FeedItemRow 的 memo 才生效。
        onToggleComplete={isTask && !overlay ? () => toggleComplete(item) : undefined}
        onRowClick={isTask && !overlay ? () => handleRowClick(item.id) : undefined}
        showScheduledBadge={showScheduledBadge}
      />
    );
  };

  const renderDraggableItem = (item: FeedItem, showScheduledBadge = false) =>
    item.type === 'task' ? (
      <SortableFeedRow
        key={item.id}
        dndId={`task:${item.id}`}
        item={drag?.origin.id === item.id ? drag.origin : item}
        // Magic Plus 松手到新任务建好之间，草稿仍是空位（不可点、不可勾选）。
        placeholder={drag?.origin.id === item.id || item.id === MAGIC_PLUS_DRAFT_ID}
        dragDisabled={multiSelectActive}
        projectTitle={item.projectId ? projectMap[item.projectId] : undefined}
        areaTitle={item.areaId ? areaMap[item.areaId] : undefined}
        selectionState={selectionStateOf(selectedIds, expandedId, item.id)}
        onToggleComplete={() => toggleComplete(item)}
        onRowClick={() => handleRowClick(item.id)}
        showScheduledBadge={
          drag?.origin.id === item.id ? drag.originGroup.startsWith('month:') : showScheduledBadge
        }
      />
    ) : (
      renderItem(item, showScheduledBadge)
    );

  // 下次预告：只读、不进 Selection（rows 只注册真实条目）
  const renderPreview = (preview: RepeatPreview, showDate = false) => (
    <RepeatPreviewRow
      key={`preview:${preview.sourceTaskId}`}
      preview={preview}
      showDate={showDate}
      projectTitle={preview.projectId ? projectMap[preview.projectId] : undefined}
      areaTitle={preview.areaId ? areaMap[preview.areaId] : undefined}
    />
  );

  const renderDay = (day: UpcomingDay) => {
    const label = day.isTomorrow
      ? t('common:tomorrow')
      : dateFormat({ weekday: 'long' }).format(fromInputDateValue(day.dateKey));

    return (
      <UpcomingDropZone
        key={day.dateKey}
        id={`date:${day.dateKey}`}
        taskIds={day.items.filter((item) => item.type === 'task').map((item) => item.id)}
      >
        <UpcomingGroupHeader id={`date:${day.dateKey}`}>
          <div className="flex items-center gap-3">
            <span className="text-title-1 tabular-nums leading-none">{day.numberLabel}</span>
            <span className="text-body tabular-nums text-muted-foreground">{label}</span>
            <div className="min-w-4 flex-1 border-t border-border" aria-hidden="true" />
          </div>
        </UpcomingGroupHeader>
        {/* 只读日程排在任务之前；按 Tag 过滤时隐藏（日程没有 Tag） */}
        {!filtering && (
          <CalendarEventList
            entries={eventsByDay.get(day.dateKey) ?? []}
            boxed={false}
            colorBar={false}
          />
        )}
        {/* 空日期只留一行高度（仍是放置目标），避免一周空档把列表拉得过长。 */}
        <div className="flex min-h-6 flex-col">
          {day.items.map((item) => renderDraggableItem(item))}
          {day.previews.map((preview) => renderPreview(preview))}
        </div>
      </UpcomingDropZone>
    );
  };

  // 浮层和占位保持拖起时的日期与徽标，跨组预览只改变落点，松手后才显示新日期。
  const activeTask = drag?.origin;
  const overlayShowsDate = drag?.originGroup.startsWith('month:') ?? false;

  return (
    <div className="flex flex-col gap-4" onClick={handleBlankClick}>
      <PageHeading nav="/upcoming">{t('nav:upcoming')}</PageHeading>
      {!isLoading && !isError && <TagFilterBar {...bar} />}
      {isLoading ? null : isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : (
        <>
          <div ref={flip.rootRef} {...dndListProps} className="flex flex-col gap-5">
            {layout.week.map(renderDay)}
            {layout.later.map((month, index) => {
              const group = groups[layout.week.length + index];
              return (
                <UpcomingDropZone
                  key={`${month.year}-${month.month}`}
                  id={group.id}
                  taskIds={group.items
                    .filter((item) => item.type === 'task')
                    .map((item) => item.id)}
                >
                  <UpcomingGroupHeader id={group.id}>
                    <h2 className="pt-4 text-title-2">
                      {month.headingKind === 'range'
                        ? `${month.month}/${month.rangeStartDay}-${month.month}/${month.rangeEndDay}`
                        : dateFormat(
                            month.showYear ? { month: 'long', year: 'numeric' } : { month: 'long' },
                          ).format(new Date(month.year, month.month - 1, 1))}
                    </h2>
                  </UpcomingGroupHeader>
                  {!filtering && (
                    <CalendarEventList
                      entries={monthEvents(month)}
                      boxed={false}
                      showDates
                      colorBar={false}
                    />
                  )}
                  {/* 与日分组保留相同的空白高度，任务或占位移入后仍能撑高分组。 */}
                  <div className="flex min-h-6 flex-col gap-1">
                    {group.items.map((item) => renderDraggableItem(item, true))}
                    {group.previews.map((preview) => renderPreview(preview, true))}
                  </div>
                </UpcomingDropZone>
              );
            })}
          </div>
          {surface.overlayActive && (
            <DragOverlay className={dragOverlayWrapperClass} dropAnimation={surface.dropAnimation}>
              {activeTask && (
                <DragOverlayCard className="relative bg-card">
                  {renderItem(activeTask, overlayShowsDate, true)}
                  <DragCountBadge count={drag?.group?.length ?? 0} />
                </DragOverlayCard>
              )}
            </DragOverlay>
          )}
        </>
      )}
    </div>
  );
}

/**
 * 多项拖拽松手：整组按原显示顺序落在被拖任务的位置，随它进入落点的分组。
 * 原本就在该组的任务保留自己的日期（月份分组内日期各不相同），其余改为
 * 被拖任务落定的日期。
 */
function withScheduleDragGroup(
  items: FeedItem[],
  moved: TaskFeedItem,
  group: Array<{ item: TaskFeedItem; groupId: string }>,
): FeedItem[] {
  const groups = upcomingGroups(buildUpcomingLayout(items, new Date()));
  const finalGroupId = groups.find((entry) =>
    entry.items.some((item) => feedKey(item) === feedKey(moved)),
  )?.id;
  const placed = group.map(({ item, groupId }): FeedItem => {
    if (item.id === moved.id) return moved;
    if (groupId === finalGroupId || item.scheduledDate === moved.scheduledDate) return item;
    return { ...item, start: Start.ANYTIME, scheduledDate: moved.scheduledDate };
  });
  return expandDragGroup(items, feedKey(moved), placed, feedKey);
}

function feedItemIdOf(item: FeedItem) {
  return item.id;
}

function sameScheduledDate(before: FeedItem, now: FeedItem) {
  const key = (item: FeedItem) => (item.scheduledDate ? toDateKey(item.scheduledDate) : null);
  return key(before) === key(now);
}
