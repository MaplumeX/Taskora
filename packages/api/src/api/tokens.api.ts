import type {
  CreatePatRequestDto,
  CreatePatResponseDto,
  PatSummaryDto,
} from '@taskora/shared';
import { apiClient } from './client';

export function listPersonalAccessTokens(): Promise<PatSummaryDto[]> {
  return apiClient.get<PatSummaryDto[]>('/auth/tokens').then((r) => r.data);
}

export function createPersonalAccessToken(
  data: CreatePatRequestDto,
): Promise<CreatePatResponseDto> {
  return apiClient.post<CreatePatResponseDto>('/auth/tokens', data).then((r) => r.data);
}

export function revokePersonalAccessToken(id: string): Promise<{ ok: true }> {
  return apiClient.delete<{ ok: true }>(`/auth/tokens/${id}`).then((r) => r.data);
}
