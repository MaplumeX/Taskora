import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { startOfToday } from '@taskora/api';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface CalendarMonthPickerProps {
  anchor: Date;
  locale: string;
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (nextAnchor: Date) => void;
  align?: 'start' | 'end';
  triggerClassName?: string;
}

const MONTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

/**
 * 轻量年月快选弹层：点击月历标题「YYYY年M月」呼出，支持切年 + 4×3 月份直跳。
 * 遵循 Things 3 纸面克制风格与毛玻璃 Popover 契约。
 */
export function CalendarMonthPicker({
  anchor,
  locale,
  label,
  open,
  onOpenChange,
  onSelect,
  align = 'end',
  triggerClassName,
}: CalendarMonthPickerProps) {
  const { t } = useTranslation();
  const [displayYear, setDisplayYear] = useState(() => anchor.getFullYear());

  useEffect(() => {
    if (open) setDisplayYear(anchor.getFullYear());
  }, [open, anchor]);

  const monthLabels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { month: 'short' });
    return MONTHS.map((month) => formatter.format(new Date(2024, month, 1)));
  }, [locale]);

  const today = startOfToday();
  const todayYear = today.getFullYear();
  const todayMonth = today.getMonth();
  const selectedYear = anchor.getFullYear();
  const selectedMonth = anchor.getMonth();

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('calendar:pickMonth')}
          className={cn(
            'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-title-2 text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 max-md:h-11',
            triggerClassName,
          )}
        >
          <span>{label}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-3">
        <div className="mb-2 flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('calendar:previousYear')}
            onClick={() => setDisplayYear((y) => y - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-body font-semibold tabular-nums text-foreground">
            {displayYear}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('calendar:nextYear')}
            onClick={() => setDisplayYear((y) => y + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((month) => {
            const isSelected = displayYear === selectedYear && month === selectedMonth;
            const isCurrentMonth = displayYear === todayYear && month === todayMonth;
            return (
              <button
                key={month}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  onSelect(new Date(displayYear, month, 1));
                  onOpenChange(false);
                }}
                className={cn(
                  'flex h-8 items-center justify-center rounded-md text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 max-md:h-11',
                  isSelected
                    ? 'bg-selection font-semibold text-primary'
                    : isCurrentMonth
                      ? 'font-semibold text-primary hover:bg-accent'
                      : 'text-foreground hover:bg-accent',
                )}
              >
                {monthLabels[month]}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
