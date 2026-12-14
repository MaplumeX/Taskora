import * as React from 'react';
import { Lock, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Hint } from '@/components/ui/hint';
import { cn } from '@/lib/utils';
import { useSomedayMark } from './somedayMark';

interface Props {
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  /** 被前置任务阻塞：显示锁定图标、禁止勾选并悬停提示阻塞原因（ADR 2026-12-14-task-dependencies）。 */
  locked?: boolean;
  lockedReason?: string;
  /** 取消态：与完成态同为实心主题色填充，仅 ✓ 换成 X；点击走 onToggle（撤销取消）。 */
  cancelled?: boolean;
  /** Someday 任务：未勾选时边框画虚线（Things 3）；SomedayMarkContext 为 false 时不画。 */
  someday?: boolean;
  /** Size override (e.g. compact calendar rows); defaults to 14px */
  className?: string;
}

export function TaskCheckbox({
  checked,
  onToggle,
  disabled,
  locked,
  lockedReason,
  cancelled,
  someday,
  className,
}: Props) {
  const { t } = useTranslation();
  const somedayMark = useSomedayMark();
  // 只在「未勾 → 勾上」的交互瞬间画勾；已完成任务首次渲染（如 Logbook）不播放。
  const wasChecked = React.useRef(checked);
  const animateCheck = checked && !wasChecked.current;
  React.useEffect(() => {
    wasChecked.current = checked;
  }, [checked]);

  const isLocked = Boolean(locked && !checked && !cancelled);
  const lockLabel = lockedReason || t('task:blockedCannotComplete');

  const button = (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-disabled={isLocked || undefined}
      data-locked={isLocked ? 'true' : undefined}
      aria-label={
        isLocked ? lockLabel : cancelled ? t('task:markUncancelled') : t('task:markComplete')
      }
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (isLocked) {
          e.preventDefault();
          return;
        }
        onToggle();
      }}
      className={cn(
        // Things 3 式：14px 圆角方框、1.5px 描边、无阴影；勾上后蓝底白勾。
        'flex shrink-0 items-center justify-center rounded-[4px] border-[1.5px] transition-colors duration-fast',
        checked || cancelled
          ? 'border-primary bg-primary text-primary-foreground'
          : isLocked
            ? 'cursor-not-allowed border-muted-foreground/35 bg-muted/50 text-muted-foreground'
            : cn(
                'border-muted-foreground/50 bg-background text-transparent hover:border-primary',
                someday && somedayMark && 'border-dashed',
              ),
        disabled && 'opacity-40',
        className ?? 'h-3.5 w-3.5',
      )}
    >
      {cancelled ? (
        <X className="h-2.5 w-2.5" strokeWidth={3.5} />
      ) : isLocked ? (
        <Lock className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
      ) : (
        <svg
          viewBox="0 0 12 12"
          aria-hidden
          className={cn('h-2.5 w-2.5', animateCheck && 'checkbox-draw')}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 6.2 5 8.6l4.5-5.2" pathLength={1} />
        </svg>
      )}
    </button>
  );

  if (isLocked) {
    return <Hint label={lockLabel}>{button}</Hint>;
  }
  return button;
}
