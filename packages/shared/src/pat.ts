export const PAT_TOKEN_PREFIX = 'tsk_' as const;

export const PAT_SCOPES = ['read', 'write', 'admin'] as const;
export type PatScope = (typeof PAT_SCOPES)[number];

const PAT_SCOPE_RANK: Record<PatScope, number> = {
  read: 1,
  write: 2,
  admin: 3,
};

export function patScopeAllows(granted: PatScope, required: PatScope): boolean {
  return PAT_SCOPE_RANK[granted] >= PAT_SCOPE_RANK[required];
}

export interface PatSummaryDto {
  id: string;
  name: string;
  prefix: string;
  scope: PatScope;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatePatRequestDto {
  name: string;
  scope: PatScope;
  expiresAt?: string | null;
}

export interface CreatePatResponseDto extends PatSummaryDto {
  token: string;
}
