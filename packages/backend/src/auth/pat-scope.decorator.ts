import { SetMetadata } from '@nestjs/common';
import type { PatScope } from '@taskora/shared';

export type AuthMode = 'jwt' | 'any';

export interface AuthenticatedRequestUser {
  id: string;
  authType: 'jwt' | 'pat';
  patScope?: PatScope;
  patId?: string;
}

export const AUTH_MODE_KEY = 'taskora:auth-mode';
export const PAT_SCOPE_KEY = 'taskora:pat-scope';

/**
 * 标记只允许登录会话 JWT 访问的敏感路由（禁止 PAT 接入）。
 * 绕过此标记会导致外部 Agent 令牌触及账号安全、BYOK 密钥或令牌签发权限。
 * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
 */
export const RequireAuthMode = (mode: AuthMode) => SetMetadata(AUTH_MODE_KEY, mode);

/**
 * 声明 PAT 访问该路由所需的最低权限级别（read / write / admin）。
 * 漏标硬删除路由会使 write 级别 PAT 执行不可逆物理删除。
 * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
 */
export const RequirePatScope = (scope: PatScope) => SetMetadata(PAT_SCOPE_KEY, scope);
