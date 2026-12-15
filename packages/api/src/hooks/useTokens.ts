import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreatePatRequestDto } from '@taskora/shared';
import {
  createPersonalAccessToken,
  listPersonalAccessTokens,
  revokePersonalAccessToken,
} from '@/api/tokens.api';

export const tokenKeys = {
  all: ['auth', 'tokens'] as const,
};

export function usePersonalAccessTokens() {
  return useQuery({
    queryKey: tokenKeys.all,
    queryFn: listPersonalAccessTokens,
    staleTime: 60 * 1000,
    retry: false,
  });
}

export function useCreatePersonalAccessToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreatePatRequestDto) => createPersonalAccessToken(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tokenKeys.all });
    },
  });
}

export function useRevokePersonalAccessToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => revokePersonalAccessToken(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tokenKeys.all });
    },
  });
}
