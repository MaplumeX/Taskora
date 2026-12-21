import { Paperclip } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { AttachmentResponseDto } from '@taskora/shared';

interface Props {
  /** 附件；空数组或 undefined 不渲染。 */
  attachments?: AttachmentResponseDto[];
  /** 列表轻量计数（优先于 attachments.length，避免折叠态触发详情查询）。 */
  count?: number;
  className?: string;
}

/** Task 行上的附件徽标：回形针，与备注 / 子任务徽标同排（ADR 2026-10-07-task-attachments-and-blob-store）。 */
export function TaskAttachmentsBadge({ attachments, count, className }: Props) {
  if ((count ?? attachments?.length ?? 0) <= 0) return null;
  return (
    <span
      data-attachments-badge
      className={cn('inline-flex items-center text-xs text-muted-foreground', className)}
    >
      <Paperclip className="h-3 w-3" />
    </span>
  );
}
