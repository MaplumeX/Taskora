import { Type } from 'typebox';
import { compact, summarizeList } from '../taskora-tool';
import {
  defineSharedTool,
  LIST_LIMIT,
  reviewIntervalSchema,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

export function buildAreaTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_areas',
      label: 'List areas',
      description:
        'List all areas (top-level life/work domains) of the user. Each area may hold projects, headings and direct tasks.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({}),
      execute: async () => {
        const areas = await deps.areas.findAll(userId);
        return summarizeList(areas, LIST_LIMIT, (a) =>
          compact({
            id: a.id,
            title: a.title,
            nextReviewDate: a.nextReviewDate,
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'create_area',
      label: 'Create area',
      description: 'Create a new top-level area. Areas organize projects and tasks.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        title: Type.String(),
        notes: Type.Optional(Type.String()),
        tagIds: Type.Optional(Type.Array(Type.String())),
        reviewInterval: Type.Optional(reviewIntervalSchema),
        nextReviewDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
      }),
      execute: async (params) => {
        const area = await deps.areas.create(userId, {
          title: params.title,
          notes: params.notes,
          ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
          ...(params.reviewInterval !== undefined ? { reviewInterval: params.reviewInterval } : {}),
          ...(params.nextReviewDate !== undefined ? { nextReviewDate: params.nextReviewDate } : {}),
        });
        return compact({ id: area.id, title: area.title });
      },
    }),
    defineSharedTool({
      name: 'update_area',
      label: 'Update area',
      description: 'Rename an area, change its notes, tags, or review settings.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        title: Type.Optional(Type.String()),
        notes: Type.Optional(Type.String()),
        tagIds: Type.Optional(Type.Array(Type.String())),
        reviewInterval: Type.Optional(reviewIntervalSchema),
        nextReviewDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
      }),
      execute: async (params) => {
        const area = await deps.areas.update(userId, params.id, {
          title: params.title,
          notes: params.notes,
          ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
          ...(params.reviewInterval !== undefined ? { reviewInterval: params.reviewInterval } : {}),
          ...(params.nextReviewDate !== undefined ? { nextReviewDate: params.nextReviewDate } : {}),
        });
        return compact({ id: area.id, title: area.title });
      },
    }),
    defineSharedTool({
      name: 'reorder_areas',
      label: 'Reorder areas',
      description:
        'Set the manual sort order of areas by passing their ids in the desired order (first id becomes the topmost area). Fetch ids first with list_areas.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        orderedIds: Type.Array(Type.String(), { description: 'Area ids in the new order' }),
      }),
      execute: async (params) => {
        await deps.areas.reorder(userId, params.orderedIds);
        return { reordered: params.orderedIds.length };
      },
    }),
    defineSharedTool({
      name: 'delete_area',
      label: 'Delete area',
      description:
        'Permanently delete an area (hard delete, cannot be undone). Its projects and tasks are moved to the Trash. Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.areas.remove(userId, params.id);
        return { id: params.id, deleted: true };
      },
    }),
  ];
}
