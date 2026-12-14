import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useFeatureEnabled, useToggleFeature } from './useFeatureEnabled';
import { usePreferencesStore } from '@/stores/preferences.store';
import * as usersApi from '@/api/users.api';

vi.mock('@/api/users.api', () => ({
  updatePreferences: vi.fn(),
}));

describe('useFeatureEnabled / useToggleFeature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePreferencesStore.setState({ features: {} });
  });

  it('defaults projectBoard to false when unset', () => {
    const { result } = renderHook(() => useFeatureEnabled('projectBoard'));
    expect(result.current).toBe(false);
  });

  it('optimistically updates and hydrates from server on success', async () => {
    vi.mocked(usersApi.updatePreferences).mockResolvedValue({
      id: 'u1',
      email: 'a@b.com',
      displayName: null,
      avatarUrl: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      preferences: {
        theme: 'system',
        language: 'zh',
        weekStartsOn: 1,
        bucketGrouping: true,
        features: { projectBoard: true },
      },
    });

    const { result } = renderHook(() => ({
      enabled: useFeatureEnabled('projectBoard'),
      toggle: useToggleFeature(),
    }));

    await act(async () => {
      await result.current.toggle('projectBoard', true);
    });

    expect(usersApi.updatePreferences).toHaveBeenCalledWith({
      features: { projectBoard: true },
    });
    expect(result.current.enabled).toBe(true);
  });

  it('rolls back and invokes onError on API failure', async () => {
    vi.mocked(usersApi.updatePreferences).mockRejectedValue(new Error('network'));
    const onError = vi.fn();

    const { result } = renderHook(() => ({
      enabled: useFeatureEnabled('projectBoard'),
      toggle: useToggleFeature(),
    }));

    await act(async () => {
      await result.current.toggle('projectBoard', true, { onError });
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(result.current.enabled).toBe(false);
  });
});
