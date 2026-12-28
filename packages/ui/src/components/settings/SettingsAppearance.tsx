import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { UpdatePreferencesDto } from '@taskora/shared';

import { Label } from '@/components/ui/label';
import {
  useMobileLayoutStore,
  usePreferencesStore,
  type Language,
  type MobileLayoutMode,
  type ThemeMode,
  type WeekStartsOn,
} from '@taskora/api';
import { useUpdatePreferences } from '@taskora/api';

import { OptionButton, SettingsOptionGroup, SettingsPage, useSettingsNav } from './SettingsList';

export default function SettingsAppearance() {
  const { t } = useTranslation(['settings', 'theme', 'common']);
  const theme = usePreferencesStore((s) => s.theme);
  const language = usePreferencesStore((s) => s.language);
  const weekStartsOn = usePreferencesStore((s) => s.weekStartsOn);
  const setTheme = usePreferencesStore((s) => s.setTheme);
  const setLanguage = usePreferencesStore((s) => s.setLanguage);
  const setWeekStartsOn = usePreferencesStore((s) => s.setWeekStartsOn);
  const mobileLayout = useMobileLayoutStore((s) => s.mode);
  const setMobileLayout = useMobileLayoutStore((s) => s.setMode);
  const updatePreferences = useUpdatePreferences();
  const mobileNav = useSettingsNav();

  const themes: { value: ThemeMode; labelKey: string }[] = [
    { value: 'light', labelKey: 'theme:light' },
    { value: 'dark', labelKey: 'theme:dark' },
    { value: 'system', labelKey: 'theme:system' },
  ];

  const languages: { value: Language; label: string }[] = [
    { value: 'zh', label: '中文' },
    { value: 'en', label: 'English' },
  ];

  const weekOptions: { value: WeekStartsOn; labelKey: string }[] = [
    { value: 0, labelKey: 'settings:sunday' },
    { value: 1, labelKey: 'settings:monday' },
  ];

  const mobileLayoutOptions: { value: MobileLayoutMode; labelKey: string }[] = [
    { value: 'hub', labelKey: 'settings:mobileLayout_hub' },
    { value: 'tabs', labelKey: 'settings:mobileLayout_tabs' },
  ];

  const syncError = () => toast.error(t('common:saveFailed'));

  // Optimistic update with rollback: capture the previous triple so a failed
  // server sync restores local state instead of leaving a silent divergence.
  const withRollback = (apply: () => void, payload: UpdatePreferencesDto) => {
    const { theme: prevTheme, language: prevLanguage, weekStartsOn: prevWeekStartsOn } =
      usePreferencesStore.getState();
    apply();
    updatePreferences.mutate(payload, {
      onError: () => {
        // Restore the exact prior triple so local and server stay consistent.
        usePreferencesStore.getState().setTheme(prevTheme);
        usePreferencesStore.getState().setLanguage(prevLanguage);
        usePreferencesStore.getState().setWeekStartsOn(prevWeekStartsOn);
        syncError();
      },
    });
  };

  const handleChangeTheme = (value: ThemeMode) => {
    withRollback(() => setTheme(value), { theme: value });
  };

  const handleChangeLanguage = (value: Language) => {
    withRollback(() => setLanguage(value), { language: value });
  };

  const handleChangeWeekStartsOn = (value: WeekStartsOn) => {
    withRollback(() => setWeekStartsOn(value), { weekStartsOn: value });
  };

  if (mobileNav) {
    // 窄屏：每项设置一组 ✓ 选项
    return (
      <SettingsPage>
        <SettingsOptionGroup
          header={t('settings:theme')}
          options={themes.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          value={theme}
          onChange={handleChangeTheme}
        />
        <SettingsOptionGroup
          header={t('settings:language')}
          options={languages}
          value={language}
          onChange={handleChangeLanguage}
        />
        <SettingsOptionGroup
          header={t('settings:weekStartsOn')}
          options={weekOptions.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          value={weekStartsOn}
          onChange={handleChangeWeekStartsOn}
        />
        <SettingsOptionGroup
          header={t('settings:mobileLayout')}
          footer={t('settings:mobileLayoutHint')}
          options={mobileLayoutOptions.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          value={mobileLayout}
          onChange={setMobileLayout}
        />
      </SettingsPage>
    );
  }

  return (
    <div className="flex max-w-lg flex-col gap-6">
      {/* 主题 */}
      <div className="flex flex-col gap-2">
        <Label>{t('settings:theme')}</Label>
        <div className="flex gap-1">
          {themes.map((opt) => (
            <OptionButton
              key={opt.value}
              active={theme === opt.value}
              onClick={() => handleChangeTheme(opt.value)}
            >
              {t(opt.labelKey)}
            </OptionButton>
          ))}
        </div>
      </div>

      {/* 语言 */}
      <div className="flex flex-col gap-2">
        <Label>{t('settings:language')}</Label>
        <div className="flex gap-1">
          {languages.map((opt) => (
            <OptionButton
              key={opt.value}
              active={language === opt.value}
              onClick={() => handleChangeLanguage(opt.value)}
            >
              {opt.label}
            </OptionButton>
          ))}
        </div>
      </div>

      {/* 每周起始日 */}
      <div className="flex flex-col gap-2">
        <Label>{t('settings:weekStartsOn')}</Label>
        <div className="flex gap-1">
          {weekOptions.map((opt) => (
            <OptionButton
              key={opt.value}
              active={weekStartsOn === opt.value}
              onClick={() => handleChangeWeekStartsOn(opt.value)}
            >
              {t(opt.labelKey)}
            </OptionButton>
          ))}
        </div>
      </div>
    </div>
  );
}