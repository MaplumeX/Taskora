import { Type } from 'typebox';
import { compact, summarizeList } from '../taskora-tool';
import {
  defineSharedTool,
  LIST_LIMIT,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

export function buildHeadingTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_headings',
      label: 'List headings',
      description:
        'List headings inside a project or area (pass projectId or areaId), or all active headings across the account when omitted.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        projectId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        includeArchived: Type.Optional(Type.Boolean()),
      }),
      execute: async (params) => {
        const headings =
          params.projectId || params.areaId
            ? await deps.projectHeadings.findAll(
                userId,
                { projectId: params.projectId, areaId: params.areaId },
                params.includeArchived ?? false,
              )
            : await deps.projectHeadings.findActive(userId);
        return summarizeList(headings, LIST_LIMIT, (h) =>
          compact({
            id: h.id,
            title: h.title,
            projectId: h.projectId,
            areaId: h.areaId,
            status: h.status,
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'create_project_heading',
      label: 'Create heading',
      description:
        'Create a static grouping heading inside a project or an area to organize its tasks (and projects under an area). Provide exactly one of projectId or areaId.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        projectId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        title: Type.String(),
      }),
      execute: async (params) => {
        const heading = await deps.projectHeadings.create(userId, {
          projectId: params.projectId,
          areaId: params.areaId,
          title: params.title,
        });
        return compact({ id: heading.id, title: heading.title });
      },
    }),
    defineSharedTool({
      name: 'update_project_heading',
      label: 'Update heading',
      description: 'Rename a heading.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        title: Type.String(),
      }),
      execute: async (params) => {
        const heading = await deps.projectHeadings.update(userId, params.id, {
          title: params.title,
        });
        return compact({ id: heading?.id ?? params.id, title: heading?.title ?? params.title });
      },
    }),
    defineSharedTool({
      name: 'reorder_project_layout',
      label: 'Reorder heading layout',
      description:
        'Reorder headings, tasks, and (for an area) projects inside a project or an area: sets the order of its headings and which items sit under which heading. Provide exactly one of projectId or areaId.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        projectId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        ungroupedTaskIds: Type.Array(Type.String(), {
          description: 'Visible task ids placed directly under the project or area, in order',
        }),
        ungroupedProjectIds: Type.Optional(
          Type.Array(Type.String(), {
            description: 'Active non-trashed project ids ungrouped in the area, in order',
          }),
        ),
        groups: Type.Array(
          Type.Object({
            headingId: Type.String(),
            taskIds: Type.Array(Type.String(), {
              description: 'Visible task ids under this heading, in order',
            }),
            projectIds: Type.Optional(
              Type.Array(Type.String(), {
                description: 'Active non-trashed project ids under this area heading, in order',
              }),
            ),
          }),
          { description: 'Headings in the new order, each with its ordered tasks (and projects)' },
        ),
      }),
      execute: async (params) => {
        await deps.projectHeadings.reorder(userId, {
          projectId: params.projectId,
          areaId: params.areaId,
          ungroupedTaskIds: params.ungroupedTaskIds,
          ungroupedProjectIds: params.ungroupedProjectIds,
          groups: params.groups,
        });
        return compact({
          projectId: params.projectId,
          areaId: params.areaId,
          headings: params.groups.length,
          ungroupedTasks: params.ungroupedTaskIds.length,
          groupedTasks: params.groups.reduce((sum, group) => sum + group.taskIds.length, 0),
        });
      },
    }),
    defineSharedTool({
      name: 'archive_project_heading',
      label: 'Archive heading',
      description:
        'Archive a heading and complete its active tasks (and active projects when under an area, without deriving repeat instances). Reversible via unarchive_project_heading.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const result = await deps.projectHeadings.archive(userId, params.id);
        return compact({ id: result?.id ?? params.id, status: result?.status ?? 'ARCHIVED' });
      },
    }),
    defineSharedTool({
      name: 'unarchive_project_heading',
      label: 'Unarchive heading',
      description: 'Restore an archived heading back to active.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const result = await deps.projectHeadings.unarchive(userId, params.id);
        return compact({ id: result?.id ?? params.id, status: result?.status ?? 'ACTIVE' });
      },
    }),
    defineSharedTool({
      name: 'move_project_heading',
      label: 'Move heading',
      description:
        'Move a heading along with all of its tasks (and projects when moving between areas) to another project or area. Provide exactly one of projectId or areaId.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        projectId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
      }),
      execute: async (params) => {
        const result = await deps.projectHeadings.move(userId, params.id, {
          projectId: params.projectId,
          areaId: params.areaId,
        });
        return compact({
          id: result?.id ?? params.id,
          projectId: result?.projectId,
          areaId: result?.areaId,
        });
      },
    }),
    defineSharedTool({
      name: 'convert_heading_to_project',
      label: 'Convert heading to project',
      description:
        'Convert a heading and its tasks into a new Project (inheriting the source area). Unavailable for area headings that contain non-trashed projects.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const project = await deps.projectHeadings.convertToProject(userId, params.id);
        return compact({ id: project.id, title: project.title, areaId: project.areaId });
      },
    }),
    defineSharedTool({
      name: 'delete_project_heading',
      label: 'Delete heading',
      description:
        'Permanently delete a heading (hard delete, cannot be undone). Its tasks and projects are soft-deleted to the trash and stay restorable. Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.projectHeadings.remove(userId, params.id);
        return { id: params.id, deleted: true };
      },
    }),
  ];
}
