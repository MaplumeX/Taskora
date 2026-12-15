import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { activeBlockedByOf, type TaskDependencyRef } from '@taskora/shared';

import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';

interface Props {
  blockedBy?: readonly TaskDependencyRef[];
  className?: string;
}

/**
 * Monochrome blocked indicator on collapsed Task rows and Board cards.
 * Uses text-muted-foreground (>= 4.5:1 on light/dark surfaces, zero new color tokens).
 * See ADR 2026-12-14-task-dependencies.
 */
export function TaskBlockedBadge({ blockedBy, className }: Props) {
  const { t } = useTranslation();
  const active = activeBlockedByOf({ blockedBy });
  if (active.length === 0) return null;

  const label = t('task:blockedBadge', { count: active.length });

  return (
    <Hint label={label}>
      <span
        data-testid="task-blocked-badge"
        aria-label={label}
        className={cn(
          'inline-flex items-center gap-0.5 text-meta tabular-nums text-muted-foreground',
          className,
        )}
      >
        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
        {active.length > 1 && <span>{active.length}</span>}
      </span>
    </Hint>
  );
}
