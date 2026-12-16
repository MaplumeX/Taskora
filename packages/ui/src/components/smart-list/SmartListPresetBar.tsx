import { useTranslation } from 'react-i18next';
import { SMART_LIST_PRESETS, type SmartListPreset } from '@taskora/shared';

import { cn } from '@/lib/utils';
import { smartListColorClass, smartListIconComponent } from './smartListTheme';

interface Props {
  onSelect: (preset: SmartListPreset) => void;
}

export function SmartListPresetBar({ onSelect }: Props) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-meta font-medium text-muted-foreground">
        {t('smartList:presetsLabel')}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {SMART_LIST_PRESETS.map((preset) => {
          const Icon = smartListIconComponent(preset.icon);
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelect(preset)}
              className={cn(
                'inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-meta font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              <Icon className={cn('h-3.5 w-3.5 shrink-0', smartListColorClass(preset.color))} />
              <span>{t(preset.titleKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
