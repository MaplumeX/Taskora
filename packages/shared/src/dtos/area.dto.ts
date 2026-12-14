import type { ReviewInterval } from '../review';
import type { TagResponseDto } from './tag.dto';

export interface CreateAreaDto {
  title: string;
  notes?: string;
  tagIds?: string[];
  /** 回顾间隔（Review Interval）；缺省取该对象类型的账号默认回顾间隔。 */
  reviewInterval?: ReviewInterval;
  /** 下次回顾日（YYYY-MM-DD）；缺省为今天加生效回顾间隔。 */
  nextReviewDate?: string;
}

export interface UpdateAreaDto {
  title?: string;
  notes?: string;
  tagIds?: string[];
  /** 回顾间隔：只改间隔，不改写下次回顾日。 */
  reviewInterval?: ReviewInterval;
  /** 下次回顾日（YYYY-MM-DD）。 */
  nextReviewDate?: string;
  /** Hide Later Items：是否隐藏稍后项（列表页的显示状态）。 */
  hideLaterItems?: boolean;
  hideBlockedItems?: boolean;
}

export interface AreaResponseDto {
  id: string;
  title: string;
  notes: string | null;
  /** 列表位次（fractional indexing 字符串，ADR 2026-09-20-local-first-engine）；列表顺序只看它。 */
  position?: string | null;
  /** 回顾间隔；null 为存量或不合法数据，按该对象类型的账号默认回顾间隔计算。 */
  reviewInterval?: ReviewInterval | null;
  /** 下次回顾日（YYYY-MM-DD）；null 为存量数据，视为今天待回顾。 */
  nextReviewDate?: string | null;
  /** 上次回顾日（YYYY-MM-DD），只由标记已回顾写入；null 为从未回顾。 */
  lastReviewedOn?: string | null;
  /** Hide Later Items：是否隐藏稍后项；缺省为显示。 */
  hideLaterItems?: boolean;
  hideBlockedItems?: boolean;
  tags?: TagResponseDto[];
  createdAt: string;
  updatedAt: string;
}
