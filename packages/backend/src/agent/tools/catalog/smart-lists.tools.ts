import { Type } from 'typebox';
import {
  SMART_LIST_COLORS,
  SMART_LIST_ICONS,
  normalizeSmartListRules,
  type SmartListColor,
  type SmartListIcon,
  type SmartListRuleGroup,
} from '@taskora/shared';

import { compact, summarizeList } from '../taskora-tool';
import {
  LIST_LIMIT,
  defineSharedTool,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

const smartListIconSchema = Type.Union(SMART_LIST_ICONS.map((v) => Type.Literal(v)));
const smartListColorSchema = Type.Union(SMART_LIST_COLORS.map((v) => Type.Literal(v)));

// Non-recursive JSON Schema envelope for MCP/LLM compatibility; runtime validation enforces
// full AST invariants (depth <= 4, nodes <= 50) via normalizeSmartListRules.
// See ADR 2026-12-16-smart-lists.
const smartListRulesSchema = Type.Object(
  {
    type: Type.Literal('group'),
    combinator: Type.Union([Type.Literal('AND'), Type.Literal('OR'), Type.Literal('NOT')]),
    children: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
      description:
        'List of condition objects ({type:"condition", field:"tags"|"start"|"later"|"scheduledDate"|"dueDate"|"container"|"attribute"|"text"|"dependency", op, ...}) or nested group objects ({type:"group", combinator:"AND"|"OR"|"NOT", children:[...]}), max depth 4, max 50 nodes.',
    }),
  },
  {
    description:
      'Nested boolean Smart List rule tree matching active, non-trashed Tasks.',
  },
);

function parseRulesParam(raw: unknown): SmartListRuleGroup {
  const normalized = normalizeSmartListRules(raw);
  if (!normalized) {
    throw new Error(
      'Invalid smart list rules: expected { type: "group", combinator: "AND"|"OR"|"NOT", children: [...] } within max depth 4 and max 50 nodes.',
    );
  }
  return normalized;
}

export function buildSmartListTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  if (!deps.smartLists) return [];
  const smartLists = deps.smartLists;

  return [
    defineSharedTool({
      name: 'list_smart_lists',
      label: 'List smart lists',
      description:
        'List all saved Smart Lists (custom rule-based dynamic task views) in sidebar order.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({}),
      execute: async () => {
        const items = await smartLists.findAll(userId);
        return {
          smartLists: items.map((l) =>
            compact({
              id: l.id,
              title: l.title,
              icon: l.icon,
              color: l.color,
              rules: l.rules,
              showCount: l.showCount,
            }),
          ),
        };
      },
    }),
    defineSharedTool({
      name: 'get_smart_list_tasks',
      label: 'Get tasks matching a smart list',
      description:
        'Evaluate a Smart List by id and return its matching active, non-trashed Tasks.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        smartListId: Type.String({ description: 'Smart List id' }),
      }),
      execute: async (params) => {
        const tasks = await smartLists.findTasks(userId, params.smartListId);
        return summarizeList(tasks, LIST_LIMIT, (t) =>
          compact({
            id: t.id,
            title: t.title,
            start: t.start,
            scheduledDate: t.scheduledDate,
            dueDate: t.dueDate,
            reminderTime: t.reminderTime,
            projectId: t.projectId,
            areaId: t.areaId,
            tagIds: t.tags?.map((tag) => tag.id),
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'create_smart_list',
      label: 'Create smart list',
      description:
        'Create a new Smart List with an optional nested AND/OR/NOT rule tree, icon, color, and sidebar count setting.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        title: Type.String(),
        icon: Type.Optional(smartListIconSchema),
        color: Type.Optional(smartListColorSchema),
        rules: Type.Optional(smartListRulesSchema),
        showCount: Type.Optional(Type.Boolean()),
      }),
      execute: async (params) => {
        const created = await smartLists.create(userId, {
          title: params.title,
          icon: params.icon as SmartListIcon | undefined,
          color: params.color as SmartListColor | undefined,
          rules: params.rules !== undefined ? parseRulesParam(params.rules) : undefined,
          showCount: params.showCount,
        });
        return compact({
          id: created.id,
          title: created.title,
          icon: created.icon,
          color: created.color,
          rules: created.rules,
          showCount: created.showCount,
        });
      },
    }),
    defineSharedTool({
      name: 'update_smart_list',
      label: 'Update smart list',
      description:
        'Update a Smart List title, icon, color, rules, or sidebar count setting.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        smartListId: Type.String({ description: 'Smart List id' }),
        title: Type.Optional(Type.String()),
        icon: Type.Optional(smartListIconSchema),
        color: Type.Optional(smartListColorSchema),
        rules: Type.Optional(smartListRulesSchema),
        showCount: Type.Optional(Type.Boolean()),
      }),
      execute: async (params) => {
        const updated = await smartLists.update(userId, params.smartListId, {
          title: params.title,
          icon: params.icon as SmartListIcon | undefined,
          color: params.color as SmartListColor | undefined,
          rules: params.rules !== undefined ? parseRulesParam(params.rules) : undefined,
          showCount: params.showCount,
        });
        return compact({
          id: updated.id,
          title: updated.title,
          icon: updated.icon,
          color: updated.color,
          rules: updated.rules,
          showCount: updated.showCount,
        });
      },
    }),
    defineSharedTool({
      name: 'delete_smart_list',
      label: 'Delete smart list',
      description:
        'Permanently delete a Smart List (hard delete; does not delete any Tasks). Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({
        smartListId: Type.String({ description: 'Smart List id' }),
      }),
      execute: async (params) => {
        await smartLists.remove(userId, params.smartListId);
        return { id: params.smartListId, deleted: true };
      },
    }),
  ];
}
