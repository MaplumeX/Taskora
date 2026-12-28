import { Link } from 'react-router-dom';
import { LayoutGrid, Tags as TagsIcon, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { AreaResponseDto, ProjectResponseDto } from '@taskora/shared';
import {
  useFeatureEnabled,
  useSmartListCountsQuery,
  useSmartListsQuery,
} from '@taskora/api';

import { MobileFab } from '@/components/layout/MobileFab';
import { SidebarProjectSection } from '@/components/layout/SidebarProjectSection';
import { mainNav, reviewNav, type NavItem } from '@/components/layout/navItems';
import { smartListColorClass, smartListIconComponent } from '@/components/smart-list/smartListTheme';
import { AppDndProvider } from '../../lib/appDnd';
import { cn } from '@/lib/utils';

const QUICK_DOCK_ROUTES = ['/calendar', '/anytime', '/someday', '/review'];

function navItemFor(to: string): NavItem {
  const item = [...mainNav, reviewNav].find((n) => n.to === to);
  if (!item) throw new Error(`unknown nav item ${to}`);
  return item;
}

interface WorkspaceProps {
  projects: ProjectResponseDto[];
  areas: AreaResponseDto[];
  reviewCount: number;
}

function SmartListsStrip() {
  const { t } = useTranslation();
  const { data: lists = [] } = useSmartListsQuery();
  const counts = useSmartListCountsQuery({ enabled: lists.length > 0 });

  if (lists.length === 0) return null;

  return (
    <section aria-label={t('nav:smartLists')} className="flex flex-col gap-2">
      <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {lists.map((list) => {
          const Icon = smartListIconComponent(list.icon);
          const color = smartListColorClass(list.color);
          const count = list.showCount ? counts[list.id] : undefined;
          return (
            <Link
              key={list.id}
              to={`/smart-lists/${list.id}`}
              className="flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-[13px] text-foreground transition-colors active:bg-accent/70 dark:border-border/60"
            >
              <Icon aria-hidden className={cn('h-3.5 w-3.5 shrink-0', color)} />
              <span className="max-w-[9.5rem] truncate font-medium">{list.title}</span>
              {count !== undefined && count > 0 && (
                <span className="text-meta tabular-nums text-muted-foreground">
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/**
 * 移动端 `tabs` 模式「浏览」工作台：
 * - 与 Today / Inbox / Upcoming / Calendar 等全部视图共享统一的吸顶 `MobileTopBar` 与
 *   图标 + `title-1` 大标题节奏；
 * - 顶部系统视图区：4 格轻量圆形图标 Dock（日历 / 随时 / 某天 / 回顾，回顾带红角标）+
 *   3 格轻量辅助链（标签 · 日志 · 废纸篓），靠留白自然分层；
 * - 用户资产区：智能列表横滑胶囊条 + 原生 `SidebarProjectSection`（无区域项目与稍后项目置顶、
 *   Area 使用 `Layers` 图标与可折叠交互、保留长按排序与 `Magic Plus` 拖进区域新建项目）。
 * See ADR 2026-12-28-mobile-bottom-tabs-layout.
 */
export function MobileBrowseWorkspace({
  projects,
  areas,
  reviewCount,
}: WorkspaceProps) {
  const { t } = useTranslation();
  const smartListsEnabled = useFeatureEnabled('smartLists');
  const logbookItem = navItemFor('/logbook');

  return (
    <div className="flex flex-col gap-4">
      <h1 className="flex items-center gap-2.5 text-title-1">
        <LayoutGrid aria-hidden className="h-7 w-7 shrink-0 text-primary" />
        {t('nav:browse')}
      </h1>

      {/* 顶部系统视图区：上层 4 格高频圆形图标 Dock + 下层 3 格轻量辅助入口，靠留白与下方用户资产自然分层 */}
      <div className="flex flex-col gap-1">
        <section aria-label={t('nav:mainNavigation')} className="grid grid-cols-4 gap-1">
          {QUICK_DOCK_ROUTES.map((to) => {
            const item = navItemFor(to);
            const Icon = item.icon;
            const badge = to === '/review' && reviewCount > 0 ? reviewCount : 0;
            return (
              <Link
                key={to}
                to={to}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1 py-1.5 transition-colors active:bg-accent/70"
              >
                <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-muted/65">
                  <Icon aria-hidden className={cn('h-5 w-5', item.colorClass)} />
                  {badge > 0 && (
                    <span
                      aria-hidden
                      className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-deadline px-1 text-center text-[10px] font-semibold leading-[18px] tabular-nums text-white"
                    >
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate text-[12px] font-medium text-foreground">
                  {t(item.labelKey)}
                </span>
              </Link>
            );
          })}
        </section>

        <nav aria-label={t('nav:moreViews')} className="grid grid-cols-3">
          <Link
            to="/tags"
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-[13px] text-muted-foreground transition-colors active:bg-accent"
          >
            <TagsIcon aria-hidden className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('nav:tags')}</span>
          </Link>
          <Link
            to="/logbook"
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-[13px] text-muted-foreground transition-colors active:bg-accent"
          >
            <logbookItem.icon aria-hidden className={cn('h-4 w-4 shrink-0', logbookItem.colorClass)} />
            <span className="truncate">{t(logbookItem.labelKey)}</span>
          </Link>
          <Link
            to="/trash"
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-[13px] text-muted-foreground transition-colors active:bg-accent"
          >
            <Trash2 aria-hidden className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('nav:trash')}</span>
          </Link>
        </nav>
      </div>

      {/* 智能列表横滑胶囊 */}
      {smartListsEnabled && <SmartListsStrip />}

      {/* 区域 / 项目：直接复用原生 SidebarProjectSection（含折叠、排序与 Magic Plus 落点） */}
      <AppDndProvider>
        <SidebarProjectSection projects={projects} areas={areas} magicPlus />
        <MobileFab scope="home" />
      </AppDndProvider>
    </div>
  );
}
