import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

interface Props {
  /** 当前列表的被阻塞任务数（Tag 过滤之后）；为 0 时不渲染。 */
  count: number;
  hidden: boolean;
  onToggle: () => void;
  className?: string;
}

/**
 * Hide Blocked Items（隐藏被阻塞项）：列表底部切换被阻塞任务显示的按钮，
 * 视觉与交互完全复用 LaterItemsToggle。不是 Selection 停留点。
 * See ADR 2026-12-14-task-dependencies.
 */
export function BlockedItemsToggle({ count, hidden, onToggle, className }: Props) {
  const { t } = useTranslation('common');
  if (count === 0) return null;
  return (
    <button
      type="button"
      data-testid="blocked-items-toggle"
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        'self-start rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/40',
        className,
      )}
    >
      <span key={hidden ? 'show' : 'hide'} className="block duration-fast animate-in fade-in-0">
        {hidden ? t('showBlockedItems', { count }) : t('hideBlockedItems')}
      </span>
    </button>
  );
}
