import { Type } from 'typebox';
import { compact } from '../taskora-tool';
import { defineSharedTool, type AnySharedTool, type ToolCatalogDeps } from '../tool-definition';

export function buildTagTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_tags',
      label: 'List tags',
      description:
        'List all tags of the user (with color). Tags nest: parentId is the parent tag (absent for top-level tags). Filtering by a tag also matches its descendants.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({}),
      execute: async () => {
        const tags = await deps.tags.findAll(userId);
        return {
          tags: tags.map((t) =>
            compact({ id: t.id, title: t.title, color: t.color, parentId: t.parentId }),
          ),
        };
      },
    }),
    defineSharedTool({
      name: 'create_tag',
      label: 'Create tag',
      description:
        'Create a new tag, optionally with a hex color (e.g. #3B82F6) and a parent tag to nest it under. Use the returned id in task/project/area tagIds.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        title: Type.String(),
        color: Type.Optional(Type.String()),
        parentId: Type.Optional(Type.String({ description: 'Parent tag id' })),
      }),
      execute: async (params) => {
        const tag = await deps.tags.create(userId, {
          title: params.title,
          color: params.color,
          parentId: params.parentId,
        });
        return compact({ id: tag.id, title: tag.title, color: tag.color, parentId: tag.parentId });
      },
    }),
    defineSharedTool({
      name: 'update_tag',
      label: 'Update tag',
      description:
        'Rename a tag, change its color, or move it under another tag (parentId; null makes it top-level). A tag cannot be moved inside its own descendants.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        title: Type.Optional(Type.String()),
        color: Type.Optional(Type.String()),
        parentId: Type.Optional(
          Type.Union([Type.String({ description: 'Parent tag id' }), Type.Null()]),
        ),
      }),
      execute: async (params) => {
        const tag = await deps.tags.update(userId, params.id, {
          title: params.title,
          color: params.color,
          parentId: params.parentId,
        });
        return compact({ id: tag.id, title: tag.title, color: tag.color, parentId: tag.parentId });
      },
    }),
    defineSharedTool({
      name: 'delete_tag',
      label: 'Delete tag',
      description:
        'Permanently delete a tag (hard delete, cannot be undone). Its child tags are promoted to top-level. Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.tags.remove(userId, params.id);
        return { id: params.id, deleted: true };
      },
    }),
  ];
}
