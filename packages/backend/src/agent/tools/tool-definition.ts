import { Type, type Static, type TSchema } from 'typebox';
import { normalizeRepeatRule } from '@taskora/engine';
import type { PatScope, RepeatRule } from '@taskora/shared';

import type { TasksService } from '../../tasks/tasks.service';
import type { ProjectsService } from '../../projects/projects.service';
import type { AreasService } from '../../areas/areas.service';
import type { TagsService } from '../../tags/tags.service';
import type { SubtasksService } from '../../subtasks/subtasks.service';
import type { ProjectHeadingsService } from '../../project-headings/project-headings.service';
import type { FeedService } from '../../feed/feed.service';
import type { ReviewService } from '../../review/review.service';
import type { SmartListsService } from '../../smart-lists/smart-lists.service';

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
}

/**
 * 协议无关的共享工具契约，同时驱动内置 Assistant（pi-agent-core）与外部 MCP Server。
 * 拆分实现会导致两端 schema 与权限语义漂移。
 * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
 */
export interface SharedToolDefinition<P extends TSchema = TSchema> {
  name: string;
  label: string;
  description: string;
  parameters: P;
  /** PAT 所需最低权限级别。 */
  scope: PatScope;
  /** MCP 标准注解。 */
  annotations: ToolAnnotations;
  /** 内置 Assistant 是否需经 beforeToolCall 弹审批卡（仅不可逆硬删除）。 */
  approvalRequired?: boolean;
  execute: (params: Static<P>) => Promise<unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous tool list
export type AnySharedTool = SharedToolDefinition<any>;

export function defineSharedTool<P extends TSchema>(
  tool: SharedToolDefinition<P>,
): SharedToolDefinition<P> {
  return tool;
}

export interface ToolCatalogDeps {
  tasks: TasksService;
  projects: ProjectsService;
  areas: AreasService;
  tags: TagsService;
  subtasks: SubtasksService;
  projectHeadings: ProjectHeadingsService;
  feed: FeedService;
  review?: ReviewService;
  smartLists?: SmartListsService;
}

export const LIST_LIMIT = 40;

export const taskViewSchema = Type.Union([
  Type.Literal('inbox'),
  Type.Literal('today'),
  Type.Literal('tomorrow'),
  Type.Literal('upcoming'),
  Type.Literal('anytime'),
  Type.Literal('someday'),
  Type.Literal('trash'),
  Type.Literal('logbook'),
  Type.Literal('deadlines'),
  Type.Literal('repeating'),
]);

export const startSchema = Type.Union(
  [Type.Literal('INBOX'), Type.Literal('ANYTIME'), Type.Literal('SOMEDAY')],
  {
    description:
      'Where the item lives: INBOX (tasks only, not yet organized), ANYTIME (can be started any time; a scheduledDate makes it Today/Upcoming), SOMEDAY (on hold, clears the date). Setting a scheduledDate implies ANYTIME.',
  },
);

export const projectStartSchema = Type.Union(
  [Type.Literal('ANYTIME'), Type.Literal('SOMEDAY')],
  {
    description:
      'ANYTIME (active; a scheduledDate defers it) or SOMEDAY (on hold, clears the date).',
  },
);

export const reminderTimeSchema = Type.String({
  description: 'Reminder time of day in HH:mm (24-hour, account time zone). Requires scheduledDate.',
});

export const repeatRuleSchema = Type.Object(
  {
    unit: Type.Union([
      Type.Literal('day'),
      Type.Literal('week'),
      Type.Literal('month'),
      Type.Literal('year'),
    ]),
    interval: Type.Integer({ minimum: 1, description: 'Every N units (1 = every day/week/…)' }),
    weekdays: Type.Optional(
      Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), {
        description: 'Only for unit "week": days of the week, 0 = Sunday … 6 = Saturday',
      }),
    ),
    monthDays: Type.Optional(
      Type.Array(Type.Integer({ minimum: 1, maximum: 31 }), {
        description:
          'Only for unit "month": days of the month, 1-31; a day past the end of a short month falls on its last day, so 31 means the last day of every month. Omit to repeat on the scheduled day.',
      }),
    ),
    anchor: Type.Optional(
      Type.Union([Type.Literal('scheduled'), Type.Literal('completion')], {
        description:
          '"scheduled" (default): next date follows the fixed rhythm from the scheduled date; "completion": next date counts from when the task is actually completed',
      }),
    ),
    until: Type.Optional(
      Type.String({ description: 'ISO date (YYYY-MM-DD): last possible occurrence' }),
    ),
  },
  {
    description:
      'Repeat rule: when the task/project is completed, the next occurrence is created automatically. Requires a scheduledDate.',
  },
);

export const reviewIntervalSchema = Type.Object({
  unit: Type.Union([
    Type.Literal('day'),
    Type.Literal('week'),
    Type.Literal('month'),
    Type.Literal('year'),
  ]),
  count: Type.Integer({ minimum: 1, description: 'Number of units between reviews' }),
});

/** 模型给的规则 → 规范形；非法时抛出可读错误让模型自行更正。 */
export function parseRepeatRuleParam(value: unknown): RepeatRule {
  const rule = normalizeRepeatRule({ anchor: 'scheduled', ...(value as object) });
  if (!rule) {
    throw new Error(
      'Invalid repeatRule: unit must be day/week/month/year, interval an integer from 1 to 999, weekdays integers 0-6 (unit week only), monthDays integers 1-31 (unit month only), anchor "scheduled" or "completion".',
    );
  }
  return rule;
}

export const REPEAT_NEEDS_DATE =
  'repeatRule requires the task to be scheduled on a date: pass a scheduledDate.';

export const PROJECT_REPEAT_NEEDS_DATE =
  'repeatRule requires the project to be scheduled on a date: pass a scheduledDate.';

export const SKIP_BLOCK_MESSAGES: Record<string, string> = {
  'not-repeating': 'the item has no repeat rule or is not scheduled on a date',
  'not-active': 'the item is completed, cancelled or in the trash',
  'no-next': 'the repeat rule has ended (until date reached); there is no next occurrence',
  'next-exists': 'the next occurrence already exists as a separate item',
};
