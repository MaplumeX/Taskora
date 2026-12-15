import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PatScope as PrismaPatScope, type PersonalAccessToken } from '@prisma/client';
import {
  PAT_TOKEN_PREFIX,
  type CreatePatResponseDto,
  type PatScope,
  type PatSummaryDto,
} from '@taskora/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePatDto } from './dto/pat.dto';
import type { AuthenticatedRequestUser } from './pat-scope.decorator';

const LAST_USED_THROTTLE_MS = 60_000;
const PREFIX_DISPLAY_LENGTH = 12;

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function toPrismaScope(scope: PatScope): PrismaPatScope {
  switch (scope) {
    case 'read':
      return PrismaPatScope.READ;
    case 'write':
      return PrismaPatScope.WRITE;
    case 'admin':
      return PrismaPatScope.ADMIN;
  }
}

function fromPrismaScope(scope: PrismaPatScope): PatScope {
  switch (scope) {
    case PrismaPatScope.READ:
      return 'read';
    case PrismaPatScope.WRITE:
      return 'write';
    case PrismaPatScope.ADMIN:
      return 'admin';
  }
}

function toSummary(row: PersonalAccessToken): PatSummaryDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scope: fromPrismaScope(row.scope),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class PatService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PatSummaryDto[]> {
    const rows = await this.prisma.personalAccessToken.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toSummary);
  }

  async create(userId: string, dto: CreatePatDto): Promise<CreatePatResponseDto> {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Token name cannot be empty');
    }

    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException('expiresAt must be a valid future ISO timestamp');
      }
    }

    const token = `${PAT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const prefix = token.slice(0, PREFIX_DISPLAY_LENGTH);
    const tokenHash = hashToken(token);

    const row = await this.prisma.personalAccessToken.create({
      data: {
        userId,
        name,
        prefix,
        tokenHash,
        scope: toPrismaScope(dto.scope),
        expiresAt,
      },
    });

    return {
      ...toSummary(row),
      token,
    };
  }

  async revoke(userId: string, tokenId: string): Promise<{ ok: true }> {
    const row = await this.prisma.personalAccessToken.findFirst({
      where: { id: tokenId, userId },
    });
    if (!row) {
      throw new NotFoundException('Personal access token not found');
    }
    if (!row.revokedAt) {
      await this.prisma.personalAccessToken.update({
        where: { id: row.id },
        data: { revokedAt: new Date() },
      });
    }
    return { ok: true };
  }

  async verify(rawToken: string): Promise<AuthenticatedRequestUser> {
    if (!rawToken.startsWith(PAT_TOKEN_PREFIX)) {
      throw new UnauthorizedException('Invalid personal access token');
    }

    const tokenHash = hashToken(rawToken);
    const row = await this.prisma.personalAccessToken.findUnique({
      where: { tokenHash },
    });

    if (!row || row.revokedAt) {
      throw new UnauthorizedException('Invalid or revoked personal access token');
    }
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Personal access token has expired');
    }

    // 节流更新 lastUsedAt，避免高频并发请求争抢行锁。
    // See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS) {
      void this.prisma.personalAccessToken
        .update({
          where: { id: row.id },
          data: { lastUsedAt: new Date(now) },
        })
        .catch(() => {
          // 刷新活跃时间失败不阻塞主业务请求
        });
    }

    return {
      id: row.userId,
      authType: 'pat',
      patScope: fromPrismaScope(row.scope),
      patId: row.id,
    };
  }
}
