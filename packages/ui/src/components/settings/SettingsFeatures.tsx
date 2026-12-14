import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { OPTIONAL_FEATURES, resolveFeatureEnabled, type FeatureId } from '@taskora/shared';
import { usePreferencesStore, useToggleFeature } from '@taskora/api';

import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SettingsGroup, SettingsPage, SettingsRow, useSettingsNav } from './SettingsList';

/**
 * 「设置 → 功能」分页：由共享注册表 OPTIONAL_FEATURES 驱动渲染开关。
 * 禁用功能只隐藏入口与回退默认形态，不改动已有实体数据。
 * See ADR 2026-12-14-optional-feature-registry.
 */
export default function SettingsFeatures() {
  const { t } = useTranslation(['settings', 'common']);
  const mobileNav = useSettingsNav();
  const features = usePreferencesStore((s) => s.features);
  const toggleFeature = useToggleFeature();

  const handleToggle = (id: FeatureId, checked: boolean) => {
    void toggleFeature(id, checked, {
      onError: () => toast.error(t('common:saveFailed')),
    });
  };

  if (mobileNav) {
    return (
      <SettingsPage>
        <p className="px-2 text-sm text-muted-foreground">{t('settings:featuresHint')}</p>
        {OPTIONAL_FEATURES.map((feature) => {
          const checked = resolveFeatureEnabled(features, feature.id);
          const switchId = `feature-${feature.id}`;
          return (
            <SettingsGroup key={feature.id} footer={t(feature.descriptionKey)}>
              <SettingsRow
                label={t(feature.titleKey)}
                htmlFor={switchId}
                control={
                  <Switch
                    id={switchId}
                    checked={checked}
                    onCheckedChange={(next) => handleToggle(feature.id, next)}
                  />
                }
              />
            </SettingsGroup>
          );
        })}
      </SettingsPage>
    );
  }

  return (
    <div className="flex max-w-lg flex-col gap-6">
      <p className="text-sm text-muted-foreground">{t('settings:featuresHint')}</p>
      {OPTIONAL_FEATURES.map((feature) => {
        const checked = resolveFeatureEnabled(features, feature.id);
        const switchId = `feature-${feature.id}`;
        return (
          <div key={feature.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={switchId}>{t(feature.titleKey)}</Label>
              <Switch
                id={switchId}
                checked={checked}
                onCheckedChange={(next) => handleToggle(feature.id, next)}
              />
            </div>
            <p className="text-sm text-muted-foreground">{t(feature.descriptionKey)}</p>
          </div>
        );
      })}
    </div>
  );
}
