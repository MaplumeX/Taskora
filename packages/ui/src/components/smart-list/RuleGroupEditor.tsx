import * as React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { ChevronDown, FolderPlus, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  SMART_LIST_COMBINATORS,
  SMART_LIST_MAX_DEPTH,
  SMART_LIST_MAX_NODES,
  type AreaResponseDto,
  type ProjectResponseDto,
  type SmartListRuleCombinator,
  type SmartListRuleGroup,
  type SmartListRuleNode,
  type TagResponseDto,
} from '@taskora/shared';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { ConditionRow } from './ConditionRow';
import {
  FIELD_ICON,
  createDefaultCondition,
  getSmartListFieldGroups,
  type ConditionField,
} from './ruleFields';

export interface RuleGroupEditorProps {
  group: SmartListRuleGroup;
  depth: number;
  totalNodes: number;
  tags: readonly TagResponseDto[];
  areas: readonly AreaResponseDto[];
  projects: readonly ProjectResponseDto[];
  taskDependenciesEnabled: boolean;
  onChange: (next: SmartListRuleGroup) => void;
  onRemove?: () => void;
}

function CombinatorGutterControl({
  combinator,
  label,
  prominent,
  ariaLabel,
  onChange,
}: {
  combinator: SmartListRuleCombinator;
  label: string;
  prominent: boolean;
  ariaLabel: string;
  onChange: (next: SmartListRuleCombinator) => void;
}) {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            'inline-flex h-7 max-md:h-9 w-full items-center justify-center gap-0.5 rounded-md px-1 text-meta select-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            prominent
              ? 'bg-background/90 font-medium text-foreground ring-1 ring-border/70 hover:bg-accent data-[state=open]:bg-accent'
              : 'text-muted-foreground hover:bg-accent/80 hover:text-foreground data-[state=open]:bg-accent',
          )}
        >
          <span className="truncate">{label}</span>
          {prominent && <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[4.5rem] w-20">
        <DropdownMenuRadioGroup
          value={combinator}
          onValueChange={(next) => onChange(next as SmartListRuleCombinator)}
          className="flex flex-col gap-0.5"
        >
          {SMART_LIST_COMBINATORS.map((comb) => (
            <DropdownMenuPrimitive.RadioItem
              key={comb}
              value={comb}
              className="relative flex h-7 cursor-default select-none items-center rounded-md px-2.5 text-sm outline-none data-[state=checked]:font-medium data-[state=checked]:[&:not([data-highlighted])]:bg-selection data-[state=checked]:[&:not([data-highlighted])]:text-foreground focus:bg-primary focus:text-primary-foreground max-md:h-11"
            >
              <span>{t(`smartList:connector_${comb}`)}</span>
            </DropdownMenuPrimitive.RadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Sentence-pill recursive rule builder (Notion / Linear style):
 * soft surface container, left-aligned Where / And / Or / Not connectors,
 * borderless condition rows, and grouped icon "+ Add Condition" menu.
 */
export function RuleGroupEditor({
  group,
  depth,
  totalNodes,
  tags,
  areas,
  projects,
  taskDependenciesEnabled,
  onChange,
  onRemove,
}: RuleGroupEditorProps) {
  const { t } = useTranslation();
  const canAddCondition = totalNodes < SMART_LIST_MAX_NODES;
  const canAddGroup = depth < SMART_LIST_MAX_DEPTH && totalNodes + 2 <= SMART_LIST_MAX_NODES;

  const fieldGroups = React.useMemo(
    () => getSmartListFieldGroups(taskDependenciesEnabled),
    [taskDependenciesEnabled],
  );

  const updateChild = (index: number, nextChild: SmartListRuleNode) => {
    const children = group.children.map((child, i) => (i === index ? nextChild : child));
    onChange({ ...group, children });
  };

  const removeChild = (index: number) => {
    onChange({ ...group, children: group.children.filter((_, i) => i !== index) });
  };

  const addCondition = (field: ConditionField) => {
    if (!canAddCondition) return;
    onChange({
      ...group,
      children: [...group.children, createDefaultCondition(field)],
    });
  };

  const addSubGroup = () => {
    if (!canAddGroup) return;
    onChange({
      ...group,
      children: [
        ...group.children,
        {
          type: 'group',
          combinator: group.combinator === 'AND' ? 'OR' : 'AND',
          children: [createDefaultCondition('tags')],
        },
      ],
    });
  };

  const setCombinator = (combinator: SmartListRuleCombinator) => {
    onChange({ ...group, combinator });
  };

  const combinatorOptions = React.useMemo(
    () =>
      SMART_LIST_COMBINATORS.map((comb) => ({
        value: comb,
        label: t(`smartList:combinator_${comb}`),
      })),
    [t],
  );

  return (
    <div
      data-rule-group-depth={depth}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-1.5',
        depth === 1
          ? 'rounded-xl bg-muted/35 p-3 max-md:p-2.5'
          : 'group/sub rounded-lg bg-background/80 p-2.5 ring-1 ring-border/50',
      )}
    >
      {/* Nested group header: compact inline sentence */}
      {depth > 1 && (
        <div className="flex items-center gap-1 pb-0.5">
          {group.combinator !== 'NOT' && (
            <span className="pl-1 text-meta text-muted-foreground">{t('smartList:matchPrefix')}</span>
          )}
          <Select<SmartListRuleCombinator>
            size="sm"
            variant="ghost"
            aria-label={t('smartList:rulesLabel')}
            value={group.combinator}
            onValueChange={setCombinator}
            options={combinatorOptions}
            contentClassName="min-w-[6.5rem]"
            className="h-7 px-1.5 text-meta font-medium"
          />
          <span className="text-meta text-muted-foreground">{t('smartList:matchSuffix')}</span>
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('smartList:removeGroup')}
              onClick={onRemove}
              className="ml-auto h-7 w-7 max-md:h-9 max-md:w-9 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover/sub:opacity-100 max-md:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}

      {group.children.length === 0 ? (
        <p className="px-2 py-2 text-meta text-muted-foreground">
          {t('smartList:allActiveTasksHint')}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {group.children.map((child, idx) => {
            const isFirst = idx === 0;
            const showProminent =
              (isFirst && group.combinator === 'NOT') ||
              (idx === 1 && group.combinator !== 'NOT') ||
              (idx === 1 && group.combinator === 'NOT');
            const gutterLabel = isFirst
              ? group.combinator === 'NOT'
                ? t('smartList:connector_NOT')
                : t('smartList:connectorWhere')
              : t(`smartList:connector_${group.combinator}`);

            return (
              <div key={child.type === 'group' ? `g-${idx}` : `c-${idx}`} className="flex items-start gap-1.5">
                <div className="w-11 shrink-0 pt-1.5 max-md:w-12 max-md:pt-2">
                  <CombinatorGutterControl
                    combinator={group.combinator}
                    label={gutterLabel}
                    prominent={showProminent}
                    ariaLabel={t('smartList:rulesLabel')}
                    onChange={setCombinator}
                  />
                </div>

                {child.type === 'group' ? (
                  <RuleGroupEditor
                    group={child}
                    depth={depth + 1}
                    totalNodes={totalNodes}
                    tags={tags}
                    areas={areas}
                    projects={projects}
                    taskDependenciesEnabled={taskDependenciesEnabled}
                    onChange={(next) => updateChild(idx, next)}
                    onRemove={() => removeChild(idx)}
                  />
                ) : (
                  <ConditionRow
                    condition={child}
                    tags={tags}
                    areas={areas}
                    projects={projects}
                    taskDependenciesEnabled={taskDependenciesEnabled}
                    onChange={(next) => updateChild(idx, next)}
                    onRemove={() => removeChild(idx)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Footer action bar: grouped icon "+ Add Condition" menu + subtle "+ Add Group" */}
      <div
        className={cn(
          'flex flex-wrap items-center gap-1 pt-1',
          group.children.length > 0 && 'pl-12 max-md:pl-0',
        )}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={!canAddCondition}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!canAddCondition}
              className="h-8 max-md:h-10 gap-1.5 px-2 text-meta font-medium text-primary hover:bg-selection/60 hover:text-primary"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span>{t('smartList:addCondition')}</span>
              <ChevronDown className="h-3 w-3 opacity-70" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {fieldGroups.map((grp, gi) => (
              <React.Fragment key={grp.labelKey}>
                {gi > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel>{t(grp.labelKey)}</DropdownMenuLabel>
                {grp.fields.map((field) => {
                  const Icon = FIELD_ICON[field];
                  return (
                    <DropdownMenuItem key={field} onSelect={() => addCondition(field)}>
                      <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                      <span>{t(`smartList:field_${field}`)}</span>
                    </DropdownMenuItem>
                  );
                })}
              </React.Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {depth < SMART_LIST_MAX_DEPTH && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canAddGroup}
            onClick={addSubGroup}
            className="h-8 max-md:h-10 gap-1.5 px-2 text-meta font-normal text-muted-foreground hover:text-foreground"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden />
            <span>{t('smartList:addGroup')}</span>
          </Button>
        )}

        {!canAddCondition && (
          <span className="px-1 text-meta text-muted-foreground">{t('smartList:maxNodesHint')}</span>
        )}
      </div>
    </div>
  );
}
