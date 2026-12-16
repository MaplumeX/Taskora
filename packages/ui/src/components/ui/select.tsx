import * as React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { ChevronDown } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SelectOptionGroup<T extends string = string> {
  label?: string;
  options: ReadonlyArray<SelectOption<T>>;
}

export interface SelectProps<T extends string = string> {
  id?: string;
  value: T;
  options?: ReadonlyArray<SelectOption<T>>;
  groups?: ReadonlyArray<SelectOptionGroup<T>>;
  onValueChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: 'default' | 'sm';
  variant?: 'outline' | 'ghost';
  align?: 'start' | 'center' | 'end';
  className?: string;
  contentClassName?: string;
  'aria-label'?: string;
}

/**
 * Custom select built on Radix DropdownMenu so menus match Taskora's
 * frosted-glass popover, keyboard navigation, and mobile touch targets
 * instead of browser-native `<select>` popups.
 */
export function Select<T extends string = string>({
  id,
  value,
  options,
  groups,
  onValueChange,
  placeholder,
  disabled,
  size = 'default',
  variant = 'outline',
  align = 'start',
  className,
  contentClassName,
  'aria-label': ariaLabel,
}: SelectProps<T>) {
  const flatOptions = React.useMemo<ReadonlyArray<SelectOption<T>>>(
    () => (groups ? groups.flatMap((g) => g.options) : (options ?? [])),
    [groups, options],
  );
  const selected = flatOptions.find((opt) => opt.value === value);

  const renderItem = (opt: SelectOption<T>) => (
    <DropdownMenuPrimitive.RadioItem
      key={opt.value}
      value={opt.value}
      disabled={opt.disabled}
      className="relative flex min-h-7 cursor-default select-none items-center gap-2 rounded-md px-2.5 py-1 text-sm outline-none data-[state=checked]:font-medium data-[state=checked]:[&:not([data-highlighted])]:bg-selection data-[state=checked]:[&:not([data-highlighted])]:text-foreground data-[state=checked]:[&:not([data-highlighted])_svg]:text-primary focus:bg-primary focus:text-primary-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-40 max-md:min-h-11 [&_svg]:shrink-0 [&:focus_svg]:text-primary-foreground"
    >
      {opt.icon && <span className="flex shrink-0 items-center text-muted-foreground">{opt.icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{opt.label}</span>
        {opt.description && (
          <span className="truncate text-meta opacity-70">{opt.description}</span>
        )}
      </span>
    </DropdownMenuPrimitive.RadioItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            'inline-flex items-center justify-between gap-1.5 rounded-md text-body select-none transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            variant === 'ghost'
              ? 'px-2 text-foreground hover:bg-accent/80 data-[state=open]:bg-accent'
              : 'border border-input bg-background px-2.5 text-foreground hover:bg-accent/50 data-[state=open]:bg-accent/60',
            size === 'sm' ? 'h-8 max-md:h-10' : 'h-9 min-h-[36px] max-md:h-11',
            className,
          )}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {selected?.icon && (
              <span className="flex shrink-0 items-center text-muted-foreground">{selected.icon}</span>
            )}
            <span className={cn('truncate', !selected && 'text-muted-foreground')}>
              {selected?.label ?? placeholder ?? ''}
            </span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className={cn(
          'min-w-[max(10rem,var(--radix-dropdown-menu-trigger-width))] max-h-72 overflow-y-auto',
          contentClassName,
        )}
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onValueChange(next as T)}
          className="flex flex-col gap-0.5"
        >
          {groups
            ? groups.map((group, gi) => (
                <React.Fragment key={group.label ?? gi}>
                  {gi > 0 && <DropdownMenuSeparator />}
                  {group.label && <DropdownMenuLabel>{group.label}</DropdownMenuLabel>}
                  {group.options.map(renderItem)}
                </React.Fragment>
              ))
            : flatOptions.map(renderItem)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
