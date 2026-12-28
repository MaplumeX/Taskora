import { Navigate } from 'react-router-dom';

import { useMobileLayoutStore } from '@taskora/api';
import { useIsDesktop } from '../../lib/use-media-query';

/**
 * `/` 的落地页：宽屏有侧边栏直接进 Today；窄屏按移动端布局偏好决定
 *（`hub` 进首页目录 `/home`，`tabs` 直接进 `/today`，See ADR 2026-12-28-mobile-bottom-tabs-layout）。
 */
export function RootRedirect() {
  const isDesktop = useIsDesktop();
  const mode = useMobileLayoutStore((s) => s.mode);
  return <Navigate to={isDesktop || mode === 'tabs' ? '/today' : '/home'} replace />;
}
