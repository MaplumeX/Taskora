import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bot, ChevronLeft, Search, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useMobileLayoutStore, useUiInteractionStore } from '@taskora/api';
import { Button } from '@/components/ui/button';
import { QuickFind } from '@/components/search/QuickFind';
import { cn } from '@/lib/utils';
import { isMobileTabRoot } from './mobileLayout';

/**
 * 返回上一列表（Things 3 iOS 的 push 导航）。有路由历史时后退；冷启动
 * 直接落在某个列表（location.key 为 'default'）时回到首页并替换当前
 * 记录，使系统返回手势在首页即可退出。
 */
export function MobileBackButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t('common:back')}
      className={cn('h-11 w-11 md:hidden', className)}
      onClick={() => {
        if (location.key !== 'default') navigate(-1);
        else navigate('/home', { replace: true });
      }}
    >
      <ChevronLeft className="h-6 w-6" />
    </Button>
  );
}

/**
 * 手机端吸顶导航条：
 * - `hub` 模式：首页（`/home`）与助手页（`/agent`）自带顶条，不渲染；其余页左返回、右搜索。
 * - `tabs` 模式：全应用统一高度吸顶（仅 `/agent` 自带对话顶栏除外），消除顶层 Tab 与
 *   子页间的大标题跳动——4 个顶层主 Tab 左侧留白、右侧集中放「搜索 / 助手 / 设置」三个
 *   单色线性图标；子页左上为 `< 返回`、右上为搜索（See ADR 2026-12-28-mobile-bottom-tabs-layout）。
 */
export function MobileTopBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const mode = useMobileLayoutStore((s) => s.mode);
  const openSettings = useUiInteractionStore((s) => s.openSettings);
  const [searchOpen, setSearchOpen] = useState(false);

  if (pathname.startsWith('/agent')) return null;
  if (mode === 'hub' && pathname === '/home') return null;

  const isTabsRoot = mode === 'tabs' && isMobileTabRoot(pathname);

  return (
    <div className="sticky top-0 z-30 flex items-center justify-between bg-background/95 px-1 py-0.5 backdrop-blur-sm md:hidden">
      {isTabsRoot ? <span aria-hidden /> : <MobileBackButton />}
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('search:title')}
          className="h-11 w-11"
          onClick={() => setSearchOpen(true)}
        >
          <Search className="h-5 w-5" />
        </Button>
        {isTabsRoot && (
          <>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('nav:assistant')}
              className="h-11 w-11"
              onClick={() => navigate('/agent')}
            >
              <Bot className="h-5 w-5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common:settings')}
              className="h-11 w-11"
              onClick={() => openSettings()}
            >
              <Settings className="h-5 w-5" />
            </Button>
          </>
        )}
      </div>
      <QuickFind open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
