import * as React from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type Activators,
  type AutoScrollOptions,
  type ClientRect,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
  type DroppableContainer,
  type KeyboardCoordinateGetter,
  type KeyboardSensorOptions,
  type MouseSensorOptions,
  type PointerSensorOptions,
  type TouchSensorOptions,
} from '@dnd-kit/core';
import { Plus } from 'lucide-react';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';

import { haptic } from '@taskora/api';

import {
  SIDEBAR_DROP_REGION_ID,
  isSidebarDropId,
  parseSidebarDropId,
  sidebarDropAccepts,
  sidebarDropId,
  type SidebarDropPayload,
  type SidebarDropTarget,
} from '@/components/layout/sidebarDrop';
import { dragOverlayWrapperClass, dropAnimation } from './dnd';
import { MAGIC_PLUS_CANCEL_RADIUS, MAGIC_PLUS_INBOX_ID, isMagicPlus } from './magicPlus';
import { cn } from './utils';

/**
 * 全应用唯一的 DndContext（ADR 2026-10-07-single-app-level-dnd-context）：侧边栏与内容区共用，任务 / 项目行
 * 才能拖到侧边栏上（Sidebar Drop）。
 *
 * 每个可拖拽的列表（以及侧边栏的项目 / 区域排序）是一个 surface，经
 * useDndSurface 登记：
 * - owns(id)：哪些拖拽源与落点 id 属于它。拖拽事件只交给拥有被拖条目的
 *   surface；碰撞检测只在它自己的落点里找（collisionDetection 缺省为
 *   closestCenter）。
 * - sidebarPayload(activeId)：拖到侧边栏时的载荷；缺省或返回 null 即不可
 *   拖到侧边栏。
 *
 * 指针在侧边栏内时（且被拖条目可拖到侧边栏），只考虑侧边栏落点：命中
 * 可接收的行则 over 为该行，否则 over 为侧边栏整体（SIDEBAR_DROP_REGION_ID）。
 * surface 收到不属于自己的 over 即视为「在列表外」，空位回到原处；在侧边
 * 栏上松手时 surface 收到的是 onDragCancel，落点动作由 onSidebarDrop 执行。
 *
 * 只能在一个 surface 里同时存在的 DragOverlay：overlayActive 为 true 的
 * surface 才渲染 DragOverlay（DndContext 只有一个浮层测量位）。
 *
 * Magic Plus（手机端添加按钮的拖动，见 lib/magicPlus.ts）：由声明了
 * magicPlus 的 surface 认领（当前页的主列表），浮层是 provider 自己渲染的
 * 圆形按钮；拖回按钮原位附近松手视为取消。指针在左下角 Inbox 目标上时
 * over 为该目标（同侧边栏，列表收回空位），在其上松手由目标自己处理。
 */

export interface DndSurface {
  owns: (id: string) => boolean;
  collisionDetection?: CollisionDetection;
  autoScroll?: boolean | AutoScrollOptions;
  /** 键盘拖拽的坐标计算（仅对 keyboardDragData 标记过的拖拽源生效）。 */
  keyboardCoordinates?: KeyboardCoordinateGetter;
  sidebarPayload?: (activeId: string) => SidebarDropPayload | null;
  /** 接收 Magic Plus 拖动（把新建的空任务放到落点）。 */
  magicPlus?: boolean;
  onDragStart?: (event: DragStartEvent) => void;
  onDragMove?: (event: DragMoveEvent) => void;
  onDragOver?: (event: DragOverEvent) => void;
  onDragEnd?: (event: DragEndEvent) => void;
  onDragCancel?: () => void;
}

/**
 * 侧边栏的自动滚动：内容在 Radix ScrollArea 里滚动。dnd-kit 默认 autoScroll
 * （20% 边缘区 + 5ms 间隔 + 10 加速度）在列表可滚动时会把指针进入底部边缘
 * 区的拖拽变成 ~2000px/s 的失控狂滚。收窄边缘区并放缓滚动，保留「贴边
 * 轻滚」的定位手感。
 */
export const SIDEBAR_AUTO_SCROLL: AutoScrollOptions = {
  threshold: { x: 0.2, y: 0.06 },
  acceleration: 4,
  interval: 20,
};

/** 允许键盘启动拖拽的拖拽源：useSortable({ data: keyboardDragData })。 */
export const keyboardDragData = { keyboardDrag: true };

/**
 * 只为显式标记的拖拽源启动键盘拖拽。共享 DndContext 的传感器作用于所有
 * 拖拽源，而大多数行的 Enter / Space 是全局键位（ADR 2026-09-17-keymap-registry-and-selection-context），不能被拦成拖拽。
 */
class OptInKeyboardSensor extends KeyboardSensor {
  static activators: Activators<KeyboardSensorOptions> = [
    {
      eventName: 'onKeyDown',
      handler: (event, options, context) =>
        context.active.data.current?.keyboardDrag === true &&
        KeyboardSensor.activators[0].handler(event, options, context) === true,
    },
  ];
}

interface ActivationContext {
  active: { data: { current?: Record<string, unknown> | undefined } };
}

const isMagicPlusSource = (context?: ActivationContext) =>
  context?.active.data.current?.magicPlus === true;

/**
 * 事件确实发生在拖拽源的 DOM 内。Portal 里的事件（行内菜单打开的计划 /
 * 重复等面板）仍沿 React 树冒泡到行上的 listeners，DOM 上却不在行内，
 * 不能把在面板里按住或拖动识别成拖这一行。
 */
const isFromOwnDom = (event: React.SyntheticEvent) =>
  event.currentTarget instanceof Node &&
  event.target instanceof Node &&
  event.currentTarget.contains(event.target);

/**
 * Magic Plus 专用：按下后移动 8px 即开始拖（不需要长按——按钮固定在角落，
 * 不在滚动容器里）。用 pointer 事件，与下面两个只认列表行的传感器各占一个
 * 事件名（dnd-kit 同一拖拽源上同名 activator 只保留最后一个）。按钮需
 * `touch-action: none`，否则触屏移动会被浏览器当作平移而 pointercancel。
 */
class MagicPlusSensor extends PointerSensor {
  static activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: (
        event: React.PointerEvent,
        options: PointerSensorOptions,
        context?: ActivationContext,
      ) =>
        isFromOwnDom(event) &&
        isMagicPlusSource(context) &&
        PointerSensor.activators[0].handler(event, options),
    },
  ];
}

class RowMouseSensor extends MouseSensor {
  static activators = [
    {
      eventName: 'onMouseDown' as const,
      handler: (event: React.MouseEvent, options: MouseSensorOptions, context?: ActivationContext) =>
        isFromOwnDom(event) &&
        !isMagicPlusSource(context) &&
        MouseSensor.activators[0].handler(event, options),
    },
  ];
}

class RowTouchSensor extends TouchSensor {
  static activators = [
    {
      eventName: 'onTouchStart' as const,
      handler: (event: React.TouchEvent, options: TouchSensorOptions, context?: ActivationContext) =>
        isFromOwnDom(event) &&
        !isMagicPlusSource(context) &&
        TouchSensor.activators[0].handler(event, options),
    },
  ];
}

/** overlaySurface 的特殊值：Magic Plus 浮层由 provider 渲染。 */
const MAGIC_PLUS_OVERLAY = 'magic-plus-overlay';

/** 拖进侧边栏时的浮层形态（对齐 Things 3 macOS）：缩窄成紧凑条并略微缩小。 */
export const SIDEBAR_OVERLAY_SCALE = 0.85;
export const SIDEBAR_OVERLAY_MIN_WIDTH = 192;
export const SIDEBAR_OVERLAY_MAX_WIDTH = 240;
export const SIDEBAR_OVERLAY_DEFAULT_WIDTH = 224;

export interface DragOverlayMetrics {
  width: number;
  height: number;
  /** 指针按下点相对被拖行左上角的偏移（浮层坐标系下指针始终停留在此处）。 */
  grabX: number;
  grabY: number;
}

export interface SidebarOverlayTransform {
  width: number;
  translateX: number;
  scale: number;
  originY: number;
}

function preferredSidebarOverlayWidth(sidebarWidth: number | null): number {
  if (!sidebarWidth || sidebarWidth <= 0) return SIDEBAR_OVERLAY_DEFAULT_WIDTH;
  return Math.min(
    SIDEBAR_OVERLAY_MAX_WIDTH,
    Math.max(SIDEBAR_OVERLAY_MIN_WIDTH, Math.round(sidebarWidth - 16)),
  );
}

/**
 * 计算浮层进入侧边栏后的目标尺寸与收拢位移：
 * - 宽度缩至略窄于侧边栏（且不超过原行宽），整体再按 SIDEBAR_OVERLAY_SCALE 轻缩；
 * - 横向向指针收拢：抓在标题前段时，被抓点留在光标正下方（不横跳）；抓在行右侧空白时，
 *   紧凑条平滑靠拢到光标处（光标落在紧凑条左侧 ~40% 位置，让复选框与标题留在侧边栏内）；
 * - 纵向以 grabY 为缩放原点，光标下方像素纵向零偏移。
 */
export function computeSidebarOverlayTransform(
  metrics: DragOverlayMetrics,
  sidebarWidth: number | null,
): SidebarOverlayTransform {
  const width = Math.min(metrics.width, preferredSidebarOverlayWidth(sidebarWidth));
  const visualWidth = width * SIDEBAR_OVERLAY_SCALE;
  const anchorX = Math.min(metrics.grabX * SIDEBAR_OVERLAY_SCALE, visualWidth * 0.4);
  return {
    width,
    translateX: metrics.grabX - anchorX,
    scale: SIDEBAR_OVERLAY_SCALE,
    originY: metrics.grabY,
  };
}

function pointerOf(event: Event | null | undefined): { x: number; y: number } | null {
  if (!event) return null;
  if ('clientX' in event && 'clientY' in event) {
    const { clientX, clientY } = event as MouseEvent;
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      return { x: clientX, y: clientY };
    }
  }
  return null;
}

interface AppDndValue {
  register: (id: string, surface: React.MutableRefObject<DndSurface>) => () => void;
  overlaySurface: string | null;
  /** 正在拖动 Magic Plus（Inbox 目标据此浮现）。 */
  magicPlusDragging: boolean;
  /** 当前有列表接收 Magic Plus（添加按钮据此决定可否拖动）。 */
  magicPlusAvailable: boolean;
  overSidebar: boolean;
  dragMetrics: DragOverlayMetrics | null;
  sidebarAreaRef: React.MutableRefObject<HTMLElement | null>;
}

const AppDndContext = React.createContext<AppDndValue | null>(null);

interface ActiveDrag {
  id: string;
  surfaceId: string;
  surface: React.MutableRefObject<DndSurface>;
  /** 可拖到侧边栏时的载荷类型。 */
  payloadKind: SidebarDropPayload['kind'] | null;
}

function liveRect(container: DroppableContainer, rects: Map<unknown, ClientRect>) {
  const rect = container.node.current?.getBoundingClientRect() ?? rects.get(container.id);
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

function contains(rect: Pick<ClientRect, 'top' | 'bottom' | 'left' | 'right'>, x: number, y: number) {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function AppDndProvider({
  children,
  onSidebarDrop,
}: {
  children: React.ReactNode;
  /** 在可接收的侧边栏行上松手；anchor 为该行的节点（落点后弹出卡片的锚点）。 */
  onSidebarDrop?: (
    payload: SidebarDropPayload,
    target: SidebarDropTarget,
    anchor: HTMLElement | null,
  ) => void;
}) {
  const surfacesRef = React.useRef(new Map<string, React.MutableRefObject<DndSurface>>());
  const activeRef = React.useRef<ActiveDrag | null>(null);
  const sidebarAreaRef = React.useRef<HTMLElement | null>(null);
  const onSidebarDropRef = React.useRef(onSidebarDrop);
  onSidebarDropRef.current = onSidebarDrop;
  const [overlaySurface, setOverlaySurface] = React.useState<string | null>(null);
  const [overSidebar, setOverSidebar] = React.useState(false);
  const [dragMetrics, setDragMetrics] = React.useState<DragOverlayMetrics | null>(null);
  const dragMetricsRef = React.useRef<DragOverlayMetrics | null>(null);
  const activatorPointRef = React.useRef<{ x: number; y: number } | null>(null);
  const [magicPlusDragging, setMagicPlusDragging] = React.useState(false);
  const [magicPlusSurfaces, setMagicPlusSurfaces] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [autoScroll, setAutoScroll] = React.useState<boolean | AutoScrollOptions>(true);

  const register = React.useCallback(
    (id: string, surface: React.MutableRefObject<DndSurface>) => {
      surfacesRef.current.set(id, surface);
      const accepts = !!surface.current.magicPlus;
      if (accepts) setMagicPlusSurfaces((prev) => new Set(prev).add(id));
      return () => {
        surfacesRef.current.delete(id);
        if (accepts) {
          setMagicPlusSurfaces((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      };
    },
    [],
  );

  const activeFor = React.useCallback((activeId: string): ActiveDrag | null => {
    if (activeRef.current?.id === activeId) return activeRef.current;
    if (isMagicPlus(activeId)) {
      // 后登记的优先：页面切换时新页的列表晚于旧页卸载前登记。
      const accepting = [...surfacesRef.current].filter(([, s]) => s.current.magicPlus);
      const [surfaceId, surface] = accepting[accepting.length - 1] ?? [];
      return surfaceId && surface ? { id: activeId, surfaceId, surface, payloadKind: null } : null;
    }
    for (const [surfaceId, surface] of surfacesRef.current) {
      if (!surface.current.owns(activeId)) continue;
      const payloadKind = surface.current.sidebarPayload?.(activeId)?.kind ?? null;
      return { id: activeId, surfaceId, surface, payloadKind };
    }
    return null;
  }, []);

  const keyboardCoordinates = React.useCallback<KeyboardCoordinateGetter>(
    (event, args) =>
      (activeRef.current?.surface.current.keyboardCoordinates ?? sortableKeyboardCoordinates)(
        event,
        args,
      ),
    [],
  );

  // 鼠标：移动 5px 激活；触摸：按住 300ms 再移动才激活，避免与列表滚动
  // 冲突（PointerSensor 会在触摸滑动 5px 时误触拖拽）。
  const sensors = useSensors(
    useSensor(MagicPlusSensor, { activationConstraint: { distance: 8 } }),
    useSensor(RowMouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(RowTouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(OptInKeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  );

  const collisionDetection = React.useCallback<CollisionDetection>(
    (args) => {
      const pointer = args.pointerCoordinates;
      if (isMagicPlus(String(args.active.id)) && pointer) {
        const inbox = args.droppableContainers.find(({ id }) => id === MAGIC_PLUS_INBOX_ID);
        const rect = inbox && liveRect(inbox, args.droppableRects);
        if (rect && contains(rect, pointer.x, pointer.y)) return [{ id: MAGIC_PLUS_INBOX_ID }];
      }
      const active = activeFor(String(args.active.id));
      if (!active) return [];
      const area = sidebarAreaRef.current?.getBoundingClientRect();
      if (active.payloadKind && pointer && area && contains(area, pointer.x, pointer.y)) {
        // 侧边栏的行随侧边栏滚动，按当前位置命中（缓存的测量可能已过时）。
        const hit = args.droppableContainers.find((container) => {
          const target = parseSidebarDropId(String(container.id));
          if (!target || !sidebarDropAccepts(active.payloadKind!, target.kind)) return false;
          const rect = liveRect(container, args.droppableRects);
          return !!rect && contains(rect, pointer.x, pointer.y);
        });
        return [{ id: hit?.id ?? SIDEBAR_DROP_REGION_ID }];
      }
      const surface = active.surface.current;
      const own = args.droppableContainers.filter((container) => {
        const id = String(container.id);
        return !isSidebarDropId(id) && id !== MAGIC_PLUS_INBOX_ID && surface.owns(id);
      });
      return (surface.collisionDetection ?? closestCenter)({ ...args, droppableContainers: own });
    },
    [activeFor],
  );

  // 记录被拖行的初始尺寸与抓握点：dnd-kit 在 onDragStart 之后的 layout effect 里
  // 才填好 active.rect.current.initial，因此在首次 dragMove / dragOver 时补采一次。
  const captureDragMetrics = (rect: ClientRect | null | undefined) => {
    if (dragMetricsRef.current || !rect || rect.width <= 0 || rect.height <= 0) return;
    const point = activatorPointRef.current;
    const grabX = point
      ? Math.min(rect.width, Math.max(0, point.x - rect.left))
      : rect.width / 2;
    const grabY = point
      ? Math.min(rect.height, Math.max(0, point.y - rect.top))
      : rect.height / 2;
    const metrics: DragOverlayMetrics = {
      width: rect.width,
      height: rect.height,
      grabX,
      grabY,
    };
    dragMetricsRef.current = metrics;
    setDragMetrics(metrics);
  };

  // overSidebar 与 dragMetrics 保持到下一次拖拽开始：松手那次渲染要据它关掉
  // 落位动画，列表内落位动画期间也保持原有尺寸基准不跳动。
  const endDrag = () => {
    activeRef.current = null;
    activatorPointRef.current = null;
    setAutoScroll(true);
    setMagicPlusDragging(false);
  };

  const handleDragStart = (event: DragStartEvent) => {
    dragMetricsRef.current = null;
    setDragMetrics(null);
    activatorPointRef.current = pointerOf(event.activatorEvent);
    if (isMagicPlus(String(event.active.id))) {
      const active = activeFor(String(event.active.id));
      activeRef.current = active;
      setOverSidebar(false);
      setOverlaySurface(MAGIC_PLUS_OVERLAY);
      setMagicPlusDragging(true);
      // 触感（对齐 Things 3 iPhone）：拖起与落位各一次；仅手机壳注入实现。
      haptic('lift');
      if (!active) return;
      setAutoScroll(active.surface.current.autoScroll ?? true);
      active.surface.current.onDragStart?.(event);
      return;
    }
    const found = activeFor(String(event.active.id));
    // Sidebar Drop 只属于桌面 / Web 指针交互：触摸长按只负责排序（带触屏的
    // 桌面上侧边栏可见，也不接收）。
    const touch =
      typeof TouchEvent !== 'undefined' && event.activatorEvent instanceof TouchEvent;
    let active = found && touch ? { ...found, payloadKind: null } : found;
    activeRef.current = active;
    setOverSidebar(false);
    if (!active) return;
    haptic('lift');
    setOverlaySurface(active.surfaceId);
    setAutoScroll(active.surface.current.autoScroll ?? true);
    active.surface.current.onDragStart?.(event);
    // 有的 surface 在 onDragStart 里才建立拖拽状态（含载荷），之后再重算一次
    // payloadKind，确保侧边栏碰撞检测与浮层收窄不因调用顺序漏判。
    if (!touch) {
      const payloadKind = active.surface.current.sidebarPayload?.(active.id)?.kind ?? null;
      if (payloadKind !== active.payloadKind) {
        active = { ...active, payloadKind };
        activeRef.current = active;
      }
    }
    if (active.payloadKind) captureDragMetrics(event.active?.rect?.current?.initial);
  };

  const handleDragMove = (event: DragMoveEvent) => {
    const active = activeRef.current;
    if (active?.payloadKind) captureDragMetrics(event.active?.rect?.current?.initial);
    active?.surface.current.onDragMove?.(event);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const active = activeRef.current;
    if (!active) return;
    if (active.payloadKind) captureDragMetrics(event.active?.rect?.current?.initial);
    const onSidebar = !!event.over && isSidebarDropId(String(event.over.id));
    setOverSidebar(onSidebar);
    setAutoScroll(onSidebar ? SIDEBAR_AUTO_SCROLL : (active.surface.current.autoScroll ?? true));
    active.surface.current.onDragOver?.(event);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const active = activeRef.current;
    endDrag();
    if (event.over?.id === MAGIC_PLUS_INBOX_ID) {
      // 落在 Inbox 目标上：列表复位，由目标打开快速添加卡片。
      active?.surface.current.onDragCancel?.();
      (event.over.data.current as MagicPlusInboxData | undefined)?.onDrop();
      haptic('drop');
      return;
    }
    if (!active) return;
    const surface = active.surface.current;
    if (
      isMagicPlus(active.id) &&
      Math.hypot(event.delta.x, event.delta.y) < MAGIC_PLUS_CANCEL_RADIUS
    ) {
      // 拖回按钮原位：取消，不新建。
      surface.onDragCancel?.();
      return;
    }
    const overId = event.over ? String(event.over.id) : null;
    if (overId === null || !isSidebarDropId(overId)) {
      surface.onDragEnd?.(event);
      if (overId !== null) haptic('drop');
      return;
    }
    // 先取载荷（含多选整组），再让列表复位（会清掉它的拖拽状态）。
    const payload = surface.sidebarPayload?.(active.id) ?? null;
    const target = parseSidebarDropId(overId);
    const data = event.over?.data?.current as SidebarDropData | undefined;
    const anchor = data?.anchor.current ?? null;
    surface.onDragCancel?.();
    if (payload && target) onSidebarDropRef.current?.(payload, target, anchor);
  };

  const handleDragCancel = () => {
    setMagicPlusDragging(false);
    const active = activeRef.current;
    endDrag();
    active?.surface.current.onDragCancel?.();
  };

  const magicPlusAvailable = magicPlusSurfaces.size > 0;
  const value = React.useMemo<AppDndValue>(
    () => ({
      register,
      overlaySurface,
      magicPlusDragging,
      magicPlusAvailable,
      overSidebar,
      dragMetrics,
      sidebarAreaRef,
    }),
    [register, overlaySurface, magicPlusDragging, magicPlusAvailable, overSidebar, dragMetrics],
  );

  return (
    <AppDndContext.Provider value={value}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        // 实时预览每次重排都会改变行位置，碰撞检测须用最新的测量结果。
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        autoScroll={autoScroll}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        {children}
        {overlaySurface === MAGIC_PLUS_OVERLAY && (
          // 跟手的是按钮本身；松手后条目已在列表里展开，不飞回。
          <DragOverlay className={dragOverlayWrapperClass} dropAnimation={null}>
            <div
              aria-hidden="true"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-popover"
            >
              <Plus className="h-6 w-6" />
            </div>
          </DragOverlay>
        )}
      </DndContext>
    </AppDndContext.Provider>
  );
}


/**
 * 登记一个拖拽 surface。返回：
 * - overlayActive：本 surface 是否持有 DragOverlay（最近一次拖拽由它发起，
 *   松手后保持到下一次拖拽，落位动画才能播完）。
 * - dropAnimation：落位动画；在侧边栏上松手时为 null（条目已离开列表，
 *   不再飞回原处）。
 */
export function useDndSurface(surface: DndSurface) {
  // 应用内始终在 AppShell 的 AppDndProvider 下；脱离应用壳单独渲染（如组件
  // 测试）时不登记，列表照常显示、只是不可拖。
  const app = React.useContext(AppDndContext);
  const register = app?.register;
  const id = React.useId();
  const surfaceRef = React.useRef(surface);
  surfaceRef.current = surface;
  // 是否接收 Magic Plus 变化时重新登记（provider 据此告诉添加按钮能否拖动）。
  const acceptsMagicPlus = !!surface.magicPlus;
  React.useLayoutEffect(
    () => register?.(id, surfaceRef),
    [register, id, acceptsMagicPlus],
  );
  return {
    overlayActive: app?.overlaySurface === id,
    dropAnimation: app?.overSidebar ? null : dropAnimation,
  } satisfies { overlayActive: boolean; dropAnimation: DropAnimation | null };
}

interface MagicPlusInboxData {
  onDrop: () => void;
}

/**
 * 左下角 Inbox 目标（Magic Plus 拖动中浮现）：返回是否在拖、指针是否在其上；
 * 在其上松手调用 onDrop。
 */
/** 当前页有列表接收 Magic Plus（不在应用壳里时为 false）。 */
export function useMagicPlusAvailable() {
  return React.useContext(AppDndContext)?.magicPlusAvailable ?? false;
}

export function useMagicPlusInboxTarget(onDrop: () => void) {
  const dragging = React.useContext(AppDndContext)?.magicPlusDragging ?? false;
  const onDropRef = React.useRef(onDrop);
  onDropRef.current = onDrop;
  const data = React.useMemo<MagicPlusInboxData>(() => ({ onDrop: () => onDropRef.current() }), []);
  const { setNodeRef, isOver } = useDroppable({
    id: MAGIC_PLUS_INBOX_ID,
    disabled: !dragging,
    data,
  });
  return { dragging, isOver: dragging && isOver, setNodeRef };
}

interface SidebarDropData {
  anchor: React.MutableRefObject<HTMLElement | null>;
}

/** 侧边栏的一行作为 Sidebar Drop 落点；isOver 时该行可接收被拖条目。 */
export function useSidebarDropTarget(target: SidebarDropTarget | null) {
  const fallbackId = React.useId();
  const anchor = React.useRef<HTMLElement | null>(null);
  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: target ? sidebarDropId(target) : `not-a-drop-target:${fallbackId}`,
    disabled: !target,
    data: { anchor } satisfies SidebarDropData,
  });
  const setNodeRef = React.useCallback(
    (node: HTMLElement | null) => {
      anchor.current = node;
      setDroppableRef(node);
    },
    [setDroppableRef],
  );
  return { setNodeRef, isOver: !!target && isOver };
}

/**
 * 支持 Sidebar Drop 的拖拽浮层外壳（对齐 Things 3 macOS）：
 * - 在主列表内保持原行宽度与阴影；
 * - 指针进入侧边栏（overSidebar）时，平滑收窄为接近侧边栏宽度的紧凑条、轻度缩小
 *   并微透明，横向向指针收拢且隐藏行尾标签/截止区以免挤掉标题；拖回列表时平滑复原。
 */
export function DragOverlayCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const app = React.useContext(AppDndContext);
  const compact = app?.overSidebar ?? false;
  const metrics = app?.dragMetrics ?? null;
  const sidebarWidth = app?.sidebarAreaRef.current?.getBoundingClientRect().width ?? null;

  let style: React.CSSProperties | undefined;
  if (compact) {
    if (metrics) {
      const next = computeSidebarOverlayTransform(metrics, sidebarWidth);
      style = {
        width: `${next.width}px`,
        transform: `translate3d(${next.translateX}px, 0px, 0px) scale(${next.scale})`,
        transformOrigin: `0px ${next.originY}px`,
      };
    } else {
      style = {
        width: `${preferredSidebarOverlayWidth(sidebarWidth)}px`,
        transform: `scale(${SIDEBAR_OVERLAY_SCALE})`,
        transformOrigin: 'left center',
      };
    }
  } else if (metrics) {
    style = {
      width: `${metrics.width}px`,
      transform: 'translate3d(0px, 0px, 0px) scale(1)',
      transformOrigin: `0px ${metrics.grabY}px`,
    };
  }

  return (
    <div
      data-sidebar-compact={compact ? '' : undefined}
      style={style}
      className={cn(
        'pointer-events-none w-full overflow-hidden transition-[width,transform,opacity,box-shadow,border-radius] duration-base ease-spring motion-reduce:transition-none',
        compact
          ? 'rounded-lg opacity-90 shadow-popover [&_[data-row-trailing]]:hidden'
          : 'rounded-md opacity-100 shadow-row-lift',
        className,
      )}
      aria-hidden="true"
      {...{ inert: '' }}
    >
      {children}
    </div>
  );
}

/**
 * 侧边栏整体：area 为命中范围（整个侧边栏），content 为滚动区内的内容
 * （作为「侧边栏整体」的 over 节点，dnd-kit 据它找到可自动滚动的容器）。
 */
export function useSidebarDropArea() {
  const sidebarAreaRef = React.useContext(AppDndContext)?.sidebarAreaRef;
  const { setNodeRef } = useDroppable({ id: SIDEBAR_DROP_REGION_ID });
  const setAreaRef = React.useCallback(
    (node: HTMLElement | null) => {
      if (sidebarAreaRef) sidebarAreaRef.current = node;
    },
    [sidebarAreaRef],
  );
  return { setAreaRef, setContentRef: setNodeRef };
}
