import {
  useMobileLayoutStore,
  useMultiSelectStore,
  useUiInteractionStore,
  type MobileLayoutMode,
} from '@taskora/api';

/** 底部标签栏固定 4 格路由（按左到右顺序）。 */
export const MOBILE_TAB_ROUTES = ['/today', '/inbox', '/upcoming', '/home'] as const;

export type MobileTabRoute = (typeof MOBILE_TAB_ROUTES)[number];

/** 底部标签栏主视图集合（不含「浏览」页，用于浏览页去重与顶栏判定）。 */
export const MOBILE_PRIMARY_TAB_ROUTES: ReadonlySet<string> = new Set([
  '/today',
  '/inbox',
  '/upcoming',
]);

/** 沉浸式或自带底部操作栏的页面：底栏自动让位隐藏，避免双底栏堆叠。 */
const MOBILE_BOTTOM_BAR_HIDDEN_PREFIXES = ['/agent', '/review/'] as const;

export function isMobileTabRoot(pathname: string): boolean {
  return (MOBILE_TAB_ROUTES as readonly string[]).includes(pathname);
}

/** 将任意路由映射为底栏高亮的 Tab：非前三项主视图一律归属「浏览」。 */
export function activeMobileTab(pathname: string): MobileTabRoute {
  if (pathname === '/today') return '/today';
  if (pathname === '/inbox') return '/inbox';
  if (pathname === '/upcoming') return '/upcoming';
  return '/home';
}

export interface MobileBottomBarVisibilityInput {
  mode: MobileLayoutMode;
  pathname: string;
  multiSelectActive: boolean;
  taskExpanded: boolean;
  graphCanvasActive: boolean;
}

// Hides the bottom tab bar whenever a competing bottom surface or full-bleed
// canvas owns the viewport so controls never stack.
// See ADR 2026-12-28-mobile-bottom-tabs-layout.
export function shouldShowMobileBottomBar({
  mode,
  pathname,
  multiSelectActive,
  taskExpanded,
  graphCanvasActive,
}: MobileBottomBarVisibilityInput): boolean {
  if (mode !== 'tabs') return false;
  if (multiSelectActive || taskExpanded || graphCanvasActive) return false;
  if (MOBILE_BOTTOM_BAR_HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return false;
  }
  return true;
}

/** 订阅全部影响底栏显隐的状态，供壳层与悬浮元素统一判断底部留白。 */
export function useMobileBottomBarVisible(pathname: string): boolean {
  const mode = useMobileLayoutStore((s) => s.mode);
  const multiSelectActive = useMultiSelectStore((s) => s.active);
  const taskExpanded = useUiInteractionStore((s) => s.expandedId !== null);
  const graphCanvasActive = useUiInteractionStore((s) => s.graphCanvasActive);
  return shouldShowMobileBottomBar({
    mode,
    pathname,
    multiSelectActive,
    taskExpanded,
    graphCanvasActive,
  });
}
