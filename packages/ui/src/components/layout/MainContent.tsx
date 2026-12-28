import {
  useCalendarQueryRefresh,
  useCurrentUser,
  useMultiSelectStore,
  useUiInteractionStore,
} from '@taskora/api';
import { Search } from 'lucide-react';
import { Suspense, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';

import { usePullToFind } from '../../lib/usePullToFind';
import { NavigationWarmup } from '../../lib/navigation-preload';
import { cn } from '@/lib/utils';
import { useMobileBottomBarVisible } from './mobileLayout';

/**
 * Canvas-style pages break out of the narrow `max-w-2xl` list container and
 * fill the main content area (full width + viewport height; the page content
 * itself stretches to fill, scrolling only as a short-viewport fallback).
 * `/calendar` keeps a small inset on wide screens and goes edge-to-edge on
 * small ones (its dense month grid needs every pixel; the page pads its header); the Assistant chat (`/agent`) goes full
 * bleed like ChatGPT — the page manages its own padding and scroll.
 * On small screens these h-full containers must clear the bottom safe-area
 * inset (gesture bar), otherwise the calendar's last grid row / the chat
 * composer sits under it.
 */
const CANVAS_ROUTES = ['/calendar'];
const FULL_BLEED_ROUTES = ['/agent'];

export function isCanvasRoute(pathname: string): boolean {
  return CANVAS_ROUTES.includes(pathname);
}

function isFullBleedRoute(pathname: string): boolean {
  return FULL_BLEED_ROUTES.includes(pathname);
}

/** 可下拉打开 Quick Find 的列表类页面（手机首页、Bucket 视图、项目 / 区域 / 标签页）。 */
const PULL_TO_FIND_ROUTES = [
  '/home',
  '/inbox',
  '/today',
  '/upcoming',
  '/anytime',
  '/someday',
  '/logbook',
  '/trash',
  '/later-projects',
  '/tags',
];
const PULL_TO_FIND_PREFIXES = ['/projects/', '/areas/', '/tags/'];

export function isPullToFindRoute(pathname: string): boolean {
  return (
    PULL_TO_FIND_ROUTES.includes(pathname) ||
    PULL_TO_FIND_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export function MainContent() {
  useCurrentUser();
  useCalendarQueryRefresh();
  const { pathname } = useLocation();
  const canvas = isCanvasRoute(pathname);
  const fullBleed = isFullBleedRoute(pathname);
  const boardCanvas = useUiInteractionStore((s) => s.boardCanvasActive);
  const graphCanvas = useUiInteractionStore((s) => s.graphCanvasActive);
  const bottomBarVisible = useMobileBottomBarVisible(pathname);
  const mainRef = useRef<HTMLElement>(null);
  // 多选模式与依赖图画布中下拉不打开搜索（避免与手机端画布纵向平移冲突）。
  // See ADR 2026-12-14-task-dependency-graph-canvas.
  const multiSelectActive = useMultiSelectStore((s) => s.active);
  const pull = usePullToFind(mainRef, () => useUiInteractionStore.getState().openSearch(), {
    enabled: isPullToFindRoute(pathname) && !multiSelectActive && !graphCanvas,
  });

  return (
    <main
      ref={mainRef}
      className={cn(
        'flex-1 bg-background scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        // Full-bleed pages own their scrolling; board canvas owns desktop vertical scrolling per column
        // (See ADR 2026-12-14-project-board-surface-contract); others scroll the main pane.
        fullBleed || graphCanvas
          ? 'overflow-hidden'
          : boardCanvas
            ? 'overflow-y-auto md:overflow-hidden'
            : 'overflow-y-auto',
      )}
    >
      {pull.distance > 0 && (
        <div
          aria-hidden
          data-testid="pull-to-find"
          data-armed={pull.armed}
          className="flex items-end justify-center overflow-hidden"
          style={{ height: pull.distance }}
        >
          <Search
            className={cn(
              'mb-2 h-5 w-5 transition-colors duration-fast',
              pull.armed ? 'text-primary' : 'text-muted-foreground',
            )}
          />
        </div>
      )}
      <div
        className={cn(
          'relative z-10 mx-auto w-full',
          fullBleed || graphCanvas
            ? 'h-full max-md:pb-[var(--safe-area-bottom)]'
            : boardCanvas
              ? // 与普通列表页保持完全相同的顶部间距（pt-2 / md:pt-10），让列表 ↔ 看板切换时页头位置纹丝不动。
                cn(
                  'pt-2 md:flex md:h-full md:flex-col md:pt-[max(0.5rem,calc(2.5rem-var(--titlebar-h,0px)))]',
                  bottomBarVisible
                    ? 'max-md:pb-[calc(3.5rem+var(--safe-area-bottom))]'
                    : 'max-md:pb-[var(--safe-area-bottom)]',
                )
              : canvas
                ? cn(
                    'h-full pt-2 md:px-6 md:pt-4',
                    bottomBarVisible
                      ? 'max-md:pb-[calc(3.5rem+var(--safe-area-bottom))]'
                      : 'max-md:pb-[var(--safe-area-bottom)]',
                  )
                : // 桌面自绘外壳的拖拽带（--titlebar-h）已在主列顶部留白，从 pt-10
                  // 里扣掉，标题与窗口顶的距离与 web 端一致。
                  // 手机端底部留出悬浮工具栏 / FAB、底栏（tabs 模式）与手势条的高度，最后一行展开后也能滚到栏上方。
                  cn(
                    'max-w-3xl px-4 pt-2 md:px-12 md:pb-12 md:pt-[max(0.5rem,calc(2.5rem-var(--titlebar-h,0px)))]',
                    bottomBarVisible
                      ? pathname === '/home'
                        ? 'pb-[calc(5rem+var(--safe-area-bottom))]'
                        : 'pb-[calc(8.75rem+var(--safe-area-bottom))]'
                      : 'pb-[calc(7.5rem+var(--safe-area-bottom))]',
                  ),
        )}
      >
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-transparent" />
            </div>
          }
        >
          <Outlet />
          <NavigationWarmup />
        </Suspense>
      </div>
    </main>
  );
}
