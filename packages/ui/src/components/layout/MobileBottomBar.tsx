import { CalendarDays, Inbox, LayoutGrid, Sun, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';

import { useReviewCount } from '@taskora/api';
import { cn } from '@/lib/utils';
import { useBucketCounts } from './useBucketCounts';
import {
  activeMobileTab,
  useMobileBottomBarVisible,
  type MobileTabRoute,
} from './mobileLayout';

interface TabSpec {
  to: MobileTabRoute;
  labelKey: string;
  icon: LucideIcon;
}

const MOBILE_TABS: TabSpec[] = [
  { to: '/today', labelKey: 'nav:today', icon: Sun },
  { to: '/inbox', labelKey: 'nav:inbox', icon: Inbox },
  { to: '/upcoming', labelKey: 'nav:upcoming', icon: CalendarDays },
  { to: '/home', labelKey: 'nav:browse', icon: LayoutGrid },
];

function formatBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/**
 * 窄屏底部标签栏（`tabs` 布局模式）：4 格主导航固定于屏幕底部，单手拇指 1 步
 * 切换高频视图；`hub` 模式及全屏/工具栏让位场景不渲染。
 */
export function MobileBottomBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const visible = useMobileBottomBarVisible(pathname);
  const { inboxCount, todayCount, todayDueCount } = useBucketCounts();
  const reviewCount = useReviewCount();

  if (!visible) return null;

  const activeTab = activeMobileTab(pathname);

  const badgeFor = (to: MobileTabRoute): { count: number; urgent: boolean } | null => {
    if (to === '/today') {
      if (todayDueCount > 0) return { count: todayDueCount, urgent: true };
      if (todayCount > 0) return { count: todayCount, urgent: false };
      return null;
    }
    if (to === '/inbox') {
      return inboxCount > 0 ? { count: inboxCount, urgent: false } : null;
    }
    if (to === '/home') {
      return reviewCount > 0 ? { count: reviewCount, urgent: true } : null;
    }
    return null;
  };

  const handleSelect = (to: MobileTabRoute) => {
    if (pathname === to) {
      document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigate(to, { replace: true });
  };

  return (
    // Uses `fixed bottom-0` without `--kb-inset` so Android's soft keyboard covers
    // the tab bar naturally instead of pushing navigation to mid-screen.
    // See ADR 2026-12-28-mobile-bottom-tabs-layout.
    <nav
      aria-label={t('nav:mainNavigation')}
      data-mobile-bottom-bar=""
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background pb-[var(--safe-area-bottom)] md:hidden"
    >
      <div className="grid h-14 grid-cols-4 items-stretch">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.to;
          const exact = pathname === tab.to;
          const badge = badgeFor(tab.to);
          const label = t(tab.labelKey);

          return (
            <button
              key={tab.to}
              type="button"
              aria-current={exact ? 'page' : undefined}
              data-active={active ? 'true' : undefined}
              data-tab-route={tab.to}
              onClick={() => handleSelect(tab.to)}
              className={cn(
                'flex h-full min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 active:bg-accent/60',
                active ? 'text-primary font-medium' : 'text-muted-foreground',
              )}
            >
              <span className="relative flex h-6 w-6 items-center justify-center">
                <Icon aria-hidden className="h-5 w-5" />
                {badge && (
                  <span
                    aria-hidden
                    data-badge-urgent={badge.urgent ? 'true' : undefined}
                    className={cn(
                      'absolute -right-2.5 -top-1 min-w-[16px] rounded-full px-1 text-center text-[10px] font-semibold leading-4 tabular-nums',
                      badge.urgent
                        ? 'bg-deadline text-white'
                        : 'bg-muted text-foreground',
                    )}
                  >
                    {formatBadge(badge.count)}
                  </span>
                )}
              </span>
              <span className="max-w-full truncate text-[11px] leading-4">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
