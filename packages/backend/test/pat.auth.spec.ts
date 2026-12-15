import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PatScope as PrismaPatScope } from '@prisma/client';
import { PAT_TOKEN_PREFIX } from '@taskora/shared';

import { PatService } from '../src/auth/pat.service';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import {
  AUTH_MODE_KEY,
  PAT_SCOPE_KEY,
  RequireAuthMode,
  RequirePatScope,
} from '../src/auth/pat-scope.decorator';
import { PatController } from '../src/auth/pat.controller';
import { UsersController } from '../src/users/users.controller';
import { AgentConversationsController } from '../src/agent/agent.controller';
import { AgentConfigController } from '../src/agent/byok/agent-config.controller';
import { SyncController } from '../src/sync/sync.controller';
import { DataPackageController } from '../src/data-package/data-package.controller';
import { CalendarController } from '../src/calendar/calendar.controller';
import { AttachmentsController } from '../src/attachments/attachments.controller';
import { BlobsController } from '../src/blobs/blobs.controller';
import { EventsController } from '../src/events/events.controller';
import { FeedController } from '../src/feed/feed.controller';
import { AreasController } from '../src/areas/areas.controller';
import { ProjectHeadingsController } from '../src/project-headings/project-headings.controller';
import { TagsController } from '../src/tags/tags.controller';
import { SubtasksController } from '../src/subtasks/subtasks.controller';

function makeContext(
  method: string,
  authHeader: string | undefined,
  controllerClass: new (...args: never[]) => unknown,
  handler: (...args: never[]) => unknown,
): { ctx: ExecutionContext; req: { method: string; headers: Record<string, string>; user?: unknown } } {
  const req: { method: string; headers: Record<string, string>; user?: unknown } = {
    method,
    headers: authHeader ? { authorization: authHeader } : {},
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
    getClass: () => controllerClass,
    getHandler: () => handler,
  } as unknown as ExecutionContext;
  return { ctx, req };
}

describe('PatService', () => {
  const rows = new Map<string, Record<string, unknown>>();
  let prisma: {
    personalAccessToken: {
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let service: PatService;

  beforeEach(() => {
    rows.clear();
    prisma = {
      personalAccessToken: {
        findMany: vi.fn(async ({ where }: { where: { userId: string; revokedAt: null } }) =>
          [...rows.values()].filter(
            (r) => r.userId === where.userId && r.revokedAt === null,
          ),
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `pat-${rows.size + 1}`,
            ...data,
            lastUsedAt: null,
            revokedAt: null,
            createdAt: new Date(),
          };
          rows.set(row.id as string, row);
          return row;
        }),
        findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
          const row = rows.get(where.id);
          return row && row.userId === where.userId ? row : null;
        }),
        findUnique: vi.fn(async ({ where }: { where: { tokenHash: string } }) => {
          return [...rows.values()].find((r) => r.tokenHash === where.tokenHash) ?? null;
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = rows.get(where.id);
          if (row) Object.assign(row, data);
          return row;
        }),
      },
    };
    service = new PatService(prisma as never);
  });

  it('creates a prefixed token, stores only sha256 hash, and verifies it', async () => {
    const created = await service.create('user-1', { name: 'Claude Code', scope: 'write' });
    expect(created.token.startsWith(PAT_TOKEN_PREFIX)).toBe(true);
    expect(created.prefix).toBe(created.token.slice(0, 12));
    expect(created.scope).toBe('write');

    const stored = rows.get(created.id)!;
    expect(stored.tokenHash).toBe(createHash('sha256').update(created.token).digest('hex'));
    expect(stored.scope).toBe(PrismaPatScope.WRITE);

    const user = await service.verify(created.token);
    expect(user).toEqual({
      id: 'user-1',
      authType: 'pat',
      patScope: 'write',
      patId: created.id,
    });
    expect(prisma.personalAccessToken.update).toHaveBeenCalledTimes(1);

    // Second verify within 60s should be throttled (no extra DB write).
    await service.verify(created.token);
    expect(prisma.personalAccessToken.update).toHaveBeenCalledTimes(1);
  });

  it('rejects empty name or past expiresAt', async () => {
    await expect(service.create('user-1', { name: '   ', scope: 'read' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.create('user-1', {
        name: 'Expired',
        scope: 'read',
        expiresAt: new Date(Date.now() - 10_000).toISOString(),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects revoked or expired tokens', async () => {
    const created = await service.create('user-1', { name: 'Temp', scope: 'admin' });
    await service.revoke('user-1', created.id);
    await expect(service.verify(created.token)).rejects.toThrow(UnauthorizedException);

    const active = await service.create('user-1', { name: 'Expiring', scope: 'read' });
    rows.get(active.id)!.expiresAt = new Date(Date.now() - 1000);
    await expect(service.verify(active.token)).rejects.toThrow(UnauthorizedException);
  });

  it('throws NotFoundException when revoking unknown or other-user token', async () => {
    const created = await service.create('user-1', { name: 'Mine', scope: 'read' });
    await expect(service.revoke('user-2', created.id)).rejects.toThrow(NotFoundException);
  });
});

describe('JwtAuthGuard — PAT scope and sensitive-route enforcement', () => {
  const reflector = new Reflector();

  class TestController {
    readHandler() {}
    writeHandler() {}

    @RequirePatScope('admin')
    adminHandler() {}

    @RequireAuthMode('jwt')
    jwtOnlyHandler() {}
  }

  function makeGuard(scope: 'read' | 'write' | 'admin') {
    const patService = {
      verify: vi.fn(async () => ({
        id: 'user-1',
        authType: 'pat' as const,
        patScope: scope,
        patId: 'pat-1',
      })),
    };
    return new JwtAuthGuard(patService as never, reflector);
  }

  it('allows read PAT on GET, rejects on POST/DELETE', async () => {
    const guard = makeGuard('read');
    const getCtx = makeContext('GET', 'Bearer tsk_abc', TestController, TestController.prototype.readHandler);
    await expect(guard.canActivate(getCtx.ctx)).resolves.toBe(true);

    const postCtx = makeContext('POST', 'Bearer tsk_abc', TestController, TestController.prototype.writeHandler);
    await expect(guard.canActivate(postCtx.ctx)).rejects.toThrow(ForbiddenException);
  });

  it('allows write PAT on GET and POST, rejects on admin-only route', async () => {
    const guard = makeGuard('write');
    const postCtx = makeContext('POST', 'Bearer tsk_abc', TestController, TestController.prototype.writeHandler);
    await expect(guard.canActivate(postCtx.ctx)).resolves.toBe(true);

    const adminCtx = makeContext('DELETE', 'Bearer tsk_abc', TestController, TestController.prototype.adminHandler);
    await expect(guard.canActivate(adminCtx.ctx)).rejects.toThrow(ForbiddenException);
  });

  it('allows admin PAT on admin-only route, but rejects on jwt-only route', async () => {
    const guard = makeGuard('admin');
    const adminCtx = makeContext('DELETE', 'Bearer tsk_abc', TestController, TestController.prototype.adminHandler);
    await expect(guard.canActivate(adminCtx.ctx)).resolves.toBe(true);

    const jwtOnlyCtx = makeContext('GET', 'Bearer tsk_abc', TestController, TestController.prototype.jwtOnlyHandler);
    await expect(guard.canActivate(jwtOnlyCtx.ctx)).rejects.toThrow(ForbiddenException);
  });

  it('marks all sensitive controllers as jwt-only and all hard-delete handlers as admin', () => {
    const jwtOnlyControllers = [
      UsersController,
      AgentConversationsController,
      AgentConfigController,
      SyncController,
      DataPackageController,
      CalendarController,
      AttachmentsController,
      BlobsController,
      EventsController,
    ];
    for (const ctrl of jwtOnlyControllers) {
      expect(Reflect.getMetadata(AUTH_MODE_KEY, ctrl)).toBe('jwt');
    }

    expect(Reflect.getMetadata(AUTH_MODE_KEY, PatController.prototype.list)).toBe('jwt');
    expect(Reflect.getMetadata(AUTH_MODE_KEY, PatController.prototype.create)).toBe('jwt');
    expect(Reflect.getMetadata(AUTH_MODE_KEY, PatController.prototype.revoke)).toBe('jwt');
    expect(Reflect.getMetadata(PAT_SCOPE_KEY, PatController.prototype.revokeCurrent)).toBe('read');

    expect(Reflect.getMetadata(PAT_SCOPE_KEY, FeedController.prototype.emptyTrash)).toBe('admin');
    expect(Reflect.getMetadata(PAT_SCOPE_KEY, AreasController.prototype.remove)).toBe('admin');
    expect(Reflect.getMetadata(PAT_SCOPE_KEY, ProjectHeadingsController.prototype.remove)).toBe('admin');
    expect(Reflect.getMetadata(PAT_SCOPE_KEY, TagsController.prototype.remove)).toBe('admin');
    expect(Reflect.getMetadata(PAT_SCOPE_KEY, SubtasksController.prototype.remove)).toBe('admin');
  });
});
