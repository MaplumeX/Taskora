import { useCallback } from 'react';
import { resolveFeatureEnabled, type FeatureId } from '@taskora/shared';

import { updatePreferences } from '@/api/users.api';
import { hydrateFromServer, usePreferencesStore } from '@/stores/preferences.store';

/** 读取指定可选功能当前是否启用（跨端同步，未设置时取注册表默认值）。 */
export function useFeatureEnabled(id: FeatureId): boolean {
  return usePreferencesStore((state) => resolveFeatureEnabled(state.features, id));
}

/** 切换可选功能：本地乐观更新并持久化到账号偏好，失败时回滚到切换前状态。 */
export function useToggleFeature() {
  return useCallback(
    (id: FeatureId, enabled: boolean, options?: { onError?: (err: unknown) => void }) => {
      const prevFeatures = usePreferencesStore.getState().features;
      usePreferencesStore.getState().setFeature(id, enabled);
      return updatePreferences({ features: { [id]: enabled } }).then(
        (user) => {
          hydrateFromServer(user.preferences);
        },
        (err) => {
          usePreferencesStore.getState().setFeatures(prevFeatures);
          options?.onError?.(err);
        },
      );
    },
    [],
  );
}
