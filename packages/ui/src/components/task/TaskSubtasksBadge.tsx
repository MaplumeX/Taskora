import { ListChecks } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { SubtaskResponseDto } from '@taskora/shared';

interface Props {
  /** Subtasks；空数组或 undefined 不渲染。 */
  subtasks?: SubtaskResponseDto[];
  /** 列表轻量计数（优先于 subtasks.length，避免折叠态触发详情查询）。 */
  count?: number;
  className?: string;
}

/** Task 行上的子任务徽标：清单图标，紧贴标题文本显示（参考 Things 3）。 */
export function TaskSubtasksBadge({ subtasks, count, className }: Props) {
  if ((count ?? subtasks?.length ?? 0) <= 0) return null;
  return (
    <span
      data-subtasks-badge
      className={cn('inline-flex items-center text-xs text-muted-foreground', className)}
    >
      <ListChecks className="h-3 w-3" />
    </span>
  );
}
