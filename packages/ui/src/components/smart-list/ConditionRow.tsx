import * as React from 'react';
import { parseCalendarDate, toInputDateValue, usePreferencesStore } from '@taskora/api';
import { Calendar as CalendarIcon, Minus, Plus, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Start,
  type AreaResponseDto,
  type ProjectResponseDto,
  type SmartListCondition,
  type TagResponseDto,
} from '@taskora/shared';

import { getCalendarLocale } from '@/components/task/fields/calendarFieldUtils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, type SelectOptionGroup } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  FIELD_ICON,
  OPS_BY_FIELD,
  changeConditionOperator,
  createDefaultCondition,
  getSmartListFieldGroups,
  type ConditionField,
} from './ruleFields';

interface PickerOption {
  id: string;
  label: string;
  color?: string | null;
}

function DaysStepper({
  value,
  unitLabel,
  onChange,
}: {
  value: number;
  unitLabel: string;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const clamp = (n: number) => Math.max(0, Math.min(3650, Math.trunc(n)));

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) onChange(clamp(parsed));
    setDraft(null);
  };

  return (
    <div className="inline-flex h-8 max-md:h-10 items-center rounded-md bg-background/90 ring-1 ring-border/70">
      <button
        type="button"
        aria-label="-1"
        disabled={value <= 0}
        onClick={() => onChange(clamp(value - 1))}
        className="inline-flex h-full w-7 max-md:w-9 items-center justify-center rounded-l-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <Minus className="h-3 w-3" aria-hidden />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={unitLabel}
        value={draft ?? String(value)}
        onChange={(e) => {
          const next = e.target.value.replace(/[^\d]/g, '');
          setDraft(next);
          if (next.length > 0) {
            const parsed = Number.parseInt(next, 10);
            if (Number.isFinite(parsed)) onChange(clamp(parsed));
          }
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(clamp(value + 1));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(clamp(value - 1));
          }
        }}
        className="w-10 bg-transparent text-center text-body tabular-nums text-foreground focus:outline-none"
      />
      <button
        type="button"
        aria-label="+1"
        disabled={value >= 3650}
        onClick={() => onChange(clamp(value + 1))}
        className="inline-flex h-full w-7 max-md:w-9 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <Plus className="h-3 w-3" aria-hidden />
      </button>
      <span className="border-l border-border/60 px-2 text-meta text-muted-foreground select-none">
        {unitLabel}
      </span>
    </div>
  );
}

function ConditionDatePicker({
  value,
  ariaLabel,
  onChange,
}: {
  value: string;
  ariaLabel: string;
  onChange: (next: string) => void;
}) {
  const { i18n } = useTranslation();
  const weekStartsOn = usePreferencesStore((s) => s.weekStartsOn);
  const [open, setOpen] = React.useState(false);
  const selected = value ? parseCalendarDate(value) : undefined;

  const formatted = selected
    ? new Intl.DateTimeFormat(i18n.language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(selected)
    : value || '—';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-md bg-background/90 px-2.5 text-body tabular-nums text-foreground ring-1 ring-border/70 transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent"
        >
          <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>{formatted}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto bg-popover p-1.5 backdrop-blur-none">
        <Calendar
          selected={selected}
          onSelect={(date) => {
            if (!date) return;
            onChange(toInputDateValue(date));
            setOpen(false);
          }}
          locale={getCalendarLocale(i18n.language)}
          weekStartsOn={weekStartsOn}
        />
      </PopoverContent>
    </Popover>
  );
}

interface MultiIdPickerProps {
  selectedIds: readonly string[];
  options: ReadonlyArray<PickerOption>;
  placeholder: string;
  removedLabel: string;
  onChange: (nextIds: string[]) => void;
}

function MultiIdPicker({
  selectedIds,
  options,
  placeholder,
  removedLabel,
  onChange,
}: MultiIdPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const optionById = React.useMemo(
    () => new Map(options.map((opt) => [opt.id, opt])),
    [options],
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query]);

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  return (
    <div className="flex min-w-[120px] flex-1 flex-wrap items-center gap-1">
      {selectedIds.map((id) => {
        const opt = optionById.get(id);
        const missing = opt === undefined;
        return (
          <span
            key={id}
            data-removed-ref={missing ? 'true' : undefined}
            className={cn(
              'inline-flex h-7 max-md:h-9 items-center gap-1.5 rounded-md px-2 text-meta',
              missing
                ? 'border border-dashed border-border bg-muted/60 text-muted-foreground'
                : 'bg-background/95 text-foreground ring-1 ring-border/70',
            )}
          >
            {opt?.color && (
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: opt.color }}
                aria-hidden
              />
            )}
            <span className="max-w-[120px] truncate">{missing ? removedLabel : opt.label}</span>
            <button
              type="button"
              onClick={() => toggle(id)}
              aria-label={`Remove ${opt?.label ?? removedLabel}`}
              className="rounded-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        );
      })}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'inline-flex h-8 max-md:h-10 items-center gap-1 rounded-md px-2 text-meta transition-colors hover:bg-accent/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent',
              selectedIds.length === 0
                ? 'bg-background/70 text-muted-foreground ring-1 ring-border/60'
                : 'text-muted-foreground',
            )}
          >
            <Plus className="h-3 w-3 shrink-0" aria-hidden />
            {selectedIds.length === 0 && <span>{placeholder}</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-60 p-1.5">
          {options.length >= 6 && (
            <div className="relative mb-1.5">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('smartList:searchOptions')}
                className="h-8 w-full rounded-md bg-muted/60 pl-7 pr-2 text-body text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          )}
          <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2 py-2.5 text-center text-meta text-muted-foreground">
                {options.length === 0 ? '—' : t('smartList:noOptionsMatch')}
              </p>
            ) : (
              filtered.map((opt) => {
                const checked = selectedIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggle(opt.id)}
                    className={cn(
                      'flex min-h-[30px] max-md:min-h-[44px] w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-body transition-colors',
                      checked
                        ? 'bg-selection font-medium text-foreground hover:bg-selection/80'
                        : 'text-foreground hover:bg-accent',
                    )}
                  >
                    {opt.color && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: opt.color }}
                        aria-hidden
                      />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export interface ConditionRowProps {
  condition: SmartListCondition;
  tags: readonly TagResponseDto[];
  areas: readonly AreaResponseDto[];
  projects: readonly ProjectResponseDto[];
  taskDependenciesEnabled: boolean;
  onChange: (next: SmartListCondition) => void;
  onRemove: () => void;
}

/**
 * Sentence-style borderless condition row:
 * [Icon + Field] [Operator] [Value control]  [hover-reveal ×]
 */
export function ConditionRow({
  condition,
  tags,
  areas,
  projects,
  taskDependenciesEnabled,
  onChange,
  onRemove,
}: ConditionRowProps) {
  const { t } = useTranslation();

  const fieldGroups = React.useMemo<SelectOptionGroup<ConditionField>[]>(() => {
    const includeDep = taskDependenciesEnabled || condition.field === 'dependency';
    return getSmartListFieldGroups(includeDep).map((grp) => ({
      label: t(grp.labelKey),
      options: grp.fields.map((field) => {
        const FieldIcon = FIELD_ICON[field];
        return {
          value: field,
          label: t(`smartList:field_${field}`),
          icon: <FieldIcon className="h-3.5 w-3.5" aria-hidden />,
        };
      }),
    }));
  }, [taskDependenciesEnabled, condition.field, t]);

  const ops = OPS_BY_FIELD[condition.field];

  const renderValueControl = () => {
    switch (condition.field) {
      case 'tags':
        if (condition.op === 'isEmpty') return null;
        return (
          <MultiIdPicker
            selectedIds={condition.tagIds ?? []}
            options={tags.map((tag) => ({ id: tag.id, label: tag.title, color: tag.color }))}
            placeholder={t('smartList:selectTags')}
            removedLabel={t('smartList:removedRef')}
            onChange={(tagIds) => onChange({ ...condition, tagIds })}
          />
        );

      case 'start':
        return (
          <div className="inline-flex flex-wrap items-center gap-1 rounded-md bg-background/80 p-0.5 ring-1 ring-border/60">
            {[Start.INBOX, Start.ANYTIME, Start.SOMEDAY].map((val) => {
              const active = condition.values.includes(val);
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? condition.values.filter((v) => v !== val)
                      : [...condition.values, val];
                    onChange({ ...condition, values: next.length > 0 ? next : [val] });
                  }}
                  className={cn(
                    'min-h-[28px] max-md:min-h-[38px] rounded px-2 text-meta font-medium transition-colors',
                    active
                      ? 'bg-selection text-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {t(`smartList:start_${val}`)}
                </button>
              );
            })}
          </div>
        );

      case 'scheduledDate':
      case 'dueDate':
        if (condition.op === 'nextDays' || condition.op === 'pastDays') {
          return (
            <DaysStepper
              value={condition.days ?? 7}
              unitLabel={t('smartList:daysUnit')}
              onChange={(days) => onChange({ ...condition, days })}
            />
          );
        }
        if (condition.op === 'before' || condition.op === 'after' || condition.op === 'on') {
          return (
            <ConditionDatePicker
              value={condition.date ?? ''}
              ariaLabel={t(`smartList:field_${condition.field}`)}
              onChange={(date) => onChange({ ...condition, date })}
            />
          );
        }
        return null;

      case 'container':
        if (condition.op === 'inArea' || condition.op === 'notInArea') {
          return (
            <MultiIdPicker
              selectedIds={condition.areaIds ?? []}
              options={areas.map((a) => ({ id: a.id, label: a.title }))}
              placeholder={t('smartList:selectAreas')}
              removedLabel={t('smartList:removedRef')}
              onChange={(areaIds) => onChange({ ...condition, areaIds })}
            />
          );
        }
        if (condition.op === 'inProject' || condition.op === 'notInProject') {
          return (
            <MultiIdPicker
              selectedIds={condition.projectIds ?? []}
              options={projects
                .filter((p) => !p.trashedAt)
                .map((p) => ({ id: p.id, label: p.title }))}
              placeholder={t('smartList:selectProjects')}
              removedLabel={t('smartList:removedRef')}
              onChange={(projectIds) => onChange({ ...condition, projectIds })}
            />
          );
        }
        return null;

      case 'text':
        return (
          <Input
            type="text"
            value={condition.query}
            placeholder={t('smartList:textPlaceholder')}
            aria-label={t('smartList:field_text')}
            onChange={(e) => onChange({ ...condition, query: e.target.value })}
            className="h-8 max-md:h-10 min-w-[130px] flex-1 bg-background/90"
          />
        );

      case 'later':
      case 'attribute':
      case 'dependency':
        return null;
    }
  };

  return (
    <div className="group/row flex min-w-0 flex-1 flex-wrap items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-background/70">
      <Select<ConditionField>
        size="sm"
        variant="ghost"
        aria-label={t('smartList:rulesLabel')}
        value={condition.field}
        onValueChange={(nextField) => onChange(createDefaultCondition(nextField))}
        groups={fieldGroups}
        className="font-medium text-foreground"
      />

      <Select
        size="sm"
        variant="ghost"
        aria-label={t(`smartList:field_${condition.field}`)}
        value={condition.op}
        onValueChange={(nextOp) => onChange(changeConditionOperator(condition, nextOp))}
        options={ops.map((op) => ({
          value: op,
          label: t(`smartList:op_${condition.field}_${op}`),
        }))}
        className="text-muted-foreground hover:text-foreground"
      />

      {renderValueControl()}

      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('smartList:removeCondition')}
        onClick={onRemove}
        className="ml-auto h-7 w-7 max-md:h-10 max-md:w-10 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 max-md:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
