import {
  Calendar,
  Clock,
  Compass,
  Flag,
  Folder,
  GitBranch,
  Search,
  Sparkles,
  Tag,
  type LucideIcon,
} from 'lucide-react';
import { Start, type SmartListCondition } from '@taskora/shared';

export type ConditionField = SmartListCondition['field'];

export interface FieldGroupSpec {
  readonly labelKey: string;
  readonly fields: readonly ConditionField[];
}

export const FIELD_ICON: Record<ConditionField, LucideIcon> = {
  dueDate: Flag,
  scheduledDate: Calendar,
  tags: Tag,
  container: Folder,
  start: Compass,
  later: Clock,
  attribute: Sparkles,
  text: Search,
  dependency: GitBranch,
};

export function getSmartListFieldGroups(includeDependency: boolean): FieldGroupSpec[] {
  return [
    {
      labelKey: 'smartList:fieldGroup_time',
      fields: ['dueDate', 'scheduledDate'],
    },
    {
      labelKey: 'smartList:fieldGroup_organize',
      fields: ['tags', 'container', 'start', 'later'],
    },
    {
      labelKey: 'smartList:fieldGroup_details',
      fields: includeDependency ? ['attribute', 'text', 'dependency'] : ['attribute', 'text'],
    },
  ];
}

export const OPS_BY_FIELD: Record<ConditionField, readonly string[]> = {
  tags: ['hasAny', 'hasAll', 'hasNone', 'isEmpty'],
  start: ['is', 'isNot'],
  later: ['isLaterItem', 'isNotLaterItem', 'inLaterProject', 'notInLaterProject'],
  scheduledDate: [
    'today',
    'tomorrow',
    'past',
    'nextDays',
    'pastDays',
    'before',
    'after',
    'on',
    'hasDate',
    'noDate',
  ],
  dueDate: ['overdue', 'today', 'nextDays', 'before', 'after', 'on', 'hasDate', 'noDate'],
  container: ['inArea', 'notInArea', 'inProject', 'notInProject', 'unfiled', 'filed'],
  attribute: [
    'hasReminder',
    'noReminder',
    'hasRepeatRule',
    'noRepeatRule',
    'hasIncompleteSubtasks',
    'noIncompleteSubtasks',
    'hasAttachments',
    'noAttachments',
    'hasNotes',
    'noNotes',
  ],
  text: ['contains', 'notContains'],
  dependency: ['unblocked', 'blocked', 'blocking'],
};

export function createDefaultCondition(field: ConditionField = 'dueDate'): SmartListCondition {
  switch (field) {
    case 'tags':
      return { type: 'condition', field: 'tags', op: 'hasAny', tagIds: [] };
    case 'start':
      return { type: 'condition', field: 'start', op: 'is', values: [Start.ANYTIME] };
    case 'later':
      return { type: 'condition', field: 'later', op: 'isNotLaterItem' };
    case 'scheduledDate':
      return { type: 'condition', field: 'scheduledDate', op: 'today' };
    case 'dueDate':
      return { type: 'condition', field: 'dueDate', op: 'nextDays', days: 7 };
    case 'container':
      return { type: 'condition', field: 'container', op: 'inArea', areaIds: [] };
    case 'attribute':
      return { type: 'condition', field: 'attribute', op: 'hasReminder' };
    case 'text':
      return { type: 'condition', field: 'text', op: 'contains', query: '' };
    case 'dependency':
      return { type: 'condition', field: 'dependency', op: 'unblocked' };
  }
}

export function changeConditionOperator(
  cond: SmartListCondition,
  nextOp: string,
): SmartListCondition {
  switch (cond.field) {
    case 'tags':
      if (nextOp === 'isEmpty') return { type: 'condition', field: 'tags', op: 'isEmpty' };
      return {
        type: 'condition',
        field: 'tags',
        op: nextOp as 'hasAny' | 'hasAll' | 'hasNone',
        tagIds: cond.tagIds ?? [],
      };
    case 'start':
      return {
        type: 'condition',
        field: 'start',
        op: nextOp as 'is' | 'isNot',
        values: cond.values.length > 0 ? cond.values : [Start.ANYTIME],
      };
    case 'later':
      return {
        type: 'condition',
        field: 'later',
        op: nextOp as 'isLaterItem' | 'isNotLaterItem' | 'inLaterProject' | 'notInLaterProject',
      };
    case 'scheduledDate':
      if (nextOp === 'nextDays' || nextOp === 'pastDays') {
        return {
          type: 'condition',
          field: 'scheduledDate',
          op: nextOp,
          days: cond.days ?? 7,
        };
      }
      if (nextOp === 'before' || nextOp === 'after' || nextOp === 'on') {
        return {
          type: 'condition',
          field: 'scheduledDate',
          op: nextOp,
          date: cond.date ?? new Date().toISOString().slice(0, 10),
        };
      }
      return {
        type: 'condition',
        field: 'scheduledDate',
        op: nextOp as 'today' | 'tomorrow' | 'past' | 'hasDate' | 'noDate',
      };
    case 'dueDate':
      if (nextOp === 'nextDays') {
        return { type: 'condition', field: 'dueDate', op: 'nextDays', days: cond.days ?? 7 };
      }
      if (nextOp === 'before' || nextOp === 'after' || nextOp === 'on') {
        return {
          type: 'condition',
          field: 'dueDate',
          op: nextOp,
          date: cond.date ?? new Date().toISOString().slice(0, 10),
        };
      }
      return {
        type: 'condition',
        field: 'dueDate',
        op: nextOp as 'today' | 'overdue' | 'hasDate' | 'noDate',
      };
    case 'container':
      if (nextOp === 'unfiled' || nextOp === 'filed') {
        return { type: 'condition', field: 'container', op: nextOp };
      }
      if (nextOp === 'inArea' || nextOp === 'notInArea') {
        return {
          type: 'condition',
          field: 'container',
          op: nextOp,
          areaIds: cond.areaIds ?? [],
        };
      }
      return {
        type: 'condition',
        field: 'container',
        op: nextOp as 'inProject' | 'notInProject',
        projectIds: cond.projectIds ?? [],
      };
    case 'attribute':
      return {
        type: 'condition',
        field: 'attribute',
        op: nextOp as SmartListCondition & { field: 'attribute' } extends { op: infer O }
          ? O
          : never,
      };
    case 'text':
      return {
        type: 'condition',
        field: 'text',
        op: nextOp as 'contains' | 'notContains',
        query: cond.query,
      };
    case 'dependency':
      return {
        type: 'condition',
        field: 'dependency',
        op: nextOp as 'blocked' | 'unblocked' | 'blocking',
      };
  }
}
