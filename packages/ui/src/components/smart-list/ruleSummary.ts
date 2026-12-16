import type { TFunction } from 'i18next';
import type {
  AreaResponseDto,
  ProjectResponseDto,
  SmartListCondition,
  SmartListRuleGroup,
  SmartListRuleNode,
  TagResponseDto,
} from '@taskora/shared';

export interface RuleSummaryLookup {
  tagsById: ReadonlyMap<string, TagResponseDto>;
  projectsById: ReadonlyMap<string, ProjectResponseDto>;
  areasById: ReadonlyMap<string, AreaResponseDto>;
}

function formatCondition(cond: SmartListCondition, t: TFunction, lookup: RuleSummaryLookup): string {
  const fieldLabel = t(`smartList:field_${cond.field}`);
  const opLabel = t(`smartList:op_${cond.field}_${cond.op}`);

  switch (cond.field) {
    case 'tags': {
      if (cond.op === 'isEmpty') return opLabel;
      const names = (cond.tagIds ?? []).map((id) => {
        const tag = lookup.tagsById.get(id);
        return tag ? `#${tag.title}` : `#${t('smartList:removedRef')}`;
      });
      return names.length > 0 ? `${opLabel} ${names.join(', ')}` : `${fieldLabel} ${opLabel}`;
    }
    case 'start': {
      const names = cond.values.map((v) => t(`smartList:start_${v}`));
      return `${fieldLabel} ${opLabel} ${names.join(' / ')}`;
    }
    case 'later':
      return opLabel;
    case 'scheduledDate': {
      if (cond.op === 'nextDays') {
        return `${fieldLabel} ${t('smartList:summaryDays', { days: cond.days ?? 0 })}`;
      }
      if (cond.op === 'pastDays') {
        return `${fieldLabel} ${t('smartList:summaryPastDays', { days: cond.days ?? 0 })}`;
      }
      if (cond.op === 'before' || cond.op === 'after' || cond.op === 'on') {
        return `${fieldLabel} ${opLabel} ${cond.date ?? ''}`;
      }
      return `${fieldLabel} · ${opLabel}`;
    }
    case 'dueDate': {
      if (cond.op === 'nextDays') {
        return `${fieldLabel} ${t('smartList:summaryDays', { days: cond.days ?? 0 })}`;
      }
      if (cond.op === 'before' || cond.op === 'after' || cond.op === 'on') {
        return `${fieldLabel} ${opLabel} ${cond.date ?? ''}`;
      }
      return opLabel;
    }
    case 'container': {
      if (cond.op === 'unfiled' || cond.op === 'filed') return opLabel;
      if (cond.op === 'inArea' || cond.op === 'notInArea') {
        const names = (cond.areaIds ?? []).map(
          (id) => lookup.areasById.get(id)?.title ?? t('smartList:removedRef'),
        );
        return names.length > 0 ? `${opLabel} ${names.join(', ')}` : opLabel;
      }
      const names = (cond.projectIds ?? []).map(
        (id) => lookup.projectsById.get(id)?.title ?? t('smartList:removedRef'),
      );
      return names.length > 0 ? `${opLabel} ${names.join(', ')}` : opLabel;
    }
    case 'attribute':
      return opLabel;
    case 'text':
      return `${opLabel} “${cond.query}”`;
    case 'dependency':
      return opLabel;
  }
}

function formatNode(node: SmartListRuleNode, t: TFunction, lookup: RuleSummaryLookup): string {
  if (node.type === 'condition') return formatCondition(node, t, lookup);
  if (node.children.length === 0) return t('smartList:summaryEmpty');
  const comb = t(`smartList:combinator_${node.combinator}`);
  const parts = node.children.map((child) => formatNode(child, t, lookup));
  return `(${comb}: ${parts.join(' · ')})`;
}

export function formatSmartListRuleSummary(
  rules: SmartListRuleGroup,
  t: TFunction,
  lookup: RuleSummaryLookup,
): string {
  if (rules.children.length === 0) return t('smartList:summaryEmpty');
  const comb = t(`smartList:combinator_${rules.combinator}`);
  const matchPrefix = t('smartList:matchPrefix');
  const sep = /^[A-Za-z]/.test(comb) ? ' ' : '';
  const prefix = rules.combinator === 'NOT' ? comb : `${matchPrefix}${sep}${comb}`;
  const parts = rules.children.map((child) => formatNode(child, t, lookup));
  return `${prefix} · ${parts.join(' · ')}`;
}
