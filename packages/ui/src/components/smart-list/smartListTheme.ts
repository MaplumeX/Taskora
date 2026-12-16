import {
  Bookmark,
  Calendar,
  Clock,
  Compass,
  Filter,
  Flag,
  Flame,
  Inbox,
  Layers,
  List,
  Sparkles,
  Tag,
  Target,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { SmartListColor, SmartListIcon } from '@taskora/shared';

export const SMART_LIST_ICON_MAP: Record<SmartListIcon, LucideIcon> = {
  sparkles: Sparkles,
  filter: Filter,
  flame: Flame,
  clock: Clock,
  flag: Flag,
  bookmark: Bookmark,
  compass: Compass,
  layers: Layers,
  tag: Tag,
  target: Target,
  zap: Zap,
  inbox: Inbox,
  calendar: Calendar,
  list: List,
};

/**
 * Light/dark calibrated 16px icon colors (all >= 3.4:1 on light sidebar #F3F4F6 and
 * >= 4.9:1 on dark sidebar #27282D). Intentionally omits Deadline red.
 * See ADR 2026-09-27-things3-visual-language and ADR 2026-12-16-smart-lists.
 */
export const SMART_LIST_COLOR_CLASS: Record<SmartListColor, string> = {
  blue: 'text-[#2563EB] dark:text-[#60A5FA]',
  indigo: 'text-[#4F46E5] dark:text-[#818CF8]',
  violet: 'text-[#7C3AED] dark:text-[#A78BFA]',
  pink: 'text-[#DB2777] dark:text-[#F472B6]',
  amber: 'text-[#B45309] dark:text-[#FBBF24]',
  emerald: 'text-[#059669] dark:text-[#34D399]',
  teal: 'text-[#0F766E] dark:text-[#2DD4BF]',
  slate: 'text-[#4B5563] dark:text-[#9CA3AF]',
};

export const SMART_LIST_SWATCH_BG: Record<SmartListColor, string> = {
  blue: 'bg-[#2563EB] dark:bg-[#60A5FA]',
  indigo: 'bg-[#4F46E5] dark:bg-[#818CF8]',
  violet: 'bg-[#7C3AED] dark:bg-[#A78BFA]',
  pink: 'bg-[#DB2777] dark:bg-[#F472B6]',
  amber: 'bg-[#B45309] dark:bg-[#FBBF24]',
  emerald: 'bg-[#059669] dark:bg-[#34D399]',
  teal: 'bg-[#0F766E] dark:bg-[#2DD4BF]',
  slate: 'bg-[#4B5563] dark:bg-[#9CA3AF]',
};

export function smartListIconComponent(icon: SmartListIcon): LucideIcon {
  return SMART_LIST_ICON_MAP[icon] ?? Sparkles;
}

export function smartListColorClass(color: SmartListColor): string {
  return SMART_LIST_COLOR_CLASS[color] ?? SMART_LIST_COLOR_CLASS.blue;
}
