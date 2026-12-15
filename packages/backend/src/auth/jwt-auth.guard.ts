import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { PAT_TOKEN_PREFIX, patScopeAllows, type PatScope } from '@taskora/shared';
import type { Request } from 'express';
import {
  AUTH_MODE_KEY,
  PAT_SCOPE_KEY,
  type AuthMode,
  type AuthenticatedRequestUser,
} from './pat-scope.decorator';
import { PatService } from './pat.service';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    @Optional() private readonly patService?: PatService,
    @Optional() private readonly reflector?: Reflector,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedRequestUser }>();
    const token = extractBearerToken(req);

    if (token && token.startsWith(PAT_TOKEN_PREFIX)) {
      if (!this.patService) {
        throw new UnauthorizedException('Personal access token authentication is not available');
      }
      req.user = await this.patService.verify(token);
      this.enforcePatPolicy(context, req, req.user);
      return true;
    }

    const ok = await super.canActivate(context);
    if (ok && req.user && !req.user.authType) {
      req.user.authType = 'jwt';
    }
    return Boolean(ok);
  }

  /**
   * 对 PAT 强制执行敏感接口隔离与默认收紧的 scope 校验。
   * 跳过此检查会让低权限或只读 PAT 越权执行写操作、硬删除或访问账号安全接口。
   * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
   */
  private enforcePatPolicy(
    context: ExecutionContext,
    req: Request,
    user: AuthenticatedRequestUser,
  ): void {
    const targets = [context.getHandler(), context.getClass()];
    const authMode = this.reflector?.getAllAndOverride<AuthMode>(AUTH_MODE_KEY, targets) ?? 'any';

    if (authMode === 'jwt') {
      throw new ForbiddenException(
        'This endpoint requires a login session and cannot be accessed with a personal access token',
      );
    }

    const explicitScope = this.reflector?.getAllAndOverride<PatScope>(PAT_SCOPE_KEY, targets);
    const requiredScope: PatScope =
      explicitScope ?? (READ_METHODS.has(req.method.toUpperCase()) ? 'read' : 'write');
    const grantedScope = user.patScope ?? 'read';

    if (!patScopeAllows(grantedScope, requiredScope)) {
      throw new ForbiddenException(
        `Personal access token scope "${grantedScope}" is insufficient (requires "${requiredScope}")`,
      );
    }
  }
}
