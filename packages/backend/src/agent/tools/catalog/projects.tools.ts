import { ConflictException } from '@nestjs/common';
import { Type } from 'typebox';
import type { Start } from '@taskora/shared';
import { compact, summarizeList } from '../taskora-tool';
import {
  defineSharedTool,
  LIST_LIMIT,
  parseRepeatRuleParam,
  PROJECT_REPEAT_NEEDS_DATE,
  projectStartSchema,
  repeatRuleSchema,
  reviewIntervalSchema,
  SKIP_BLOCK_MESSAGES,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

export function buildProjectTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_projects',
      label: 'List projects',
      description:
        'List projects with their area, status, task counts and dates. Optionally filter by view: "all" / "active" (all non-trashed active projects, including Later Projects) or "logged" (completed projects in Logbook).',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        view: Type.Optional(
          Type.Union([Type.Literal('active'), Type.Literal('all'), Type.Literal('logged')]),
        ),
      }),
      execute: async (params) => {
        const projects = params.view
          ? await deps.projects.findAll(userId, params.view)
          : await deps.projects.findAll(userId);
        return summarizeList(projects, LIST_LIMIT, (p) =>
          compact({
            id: p.id,
            title: p.title,
            areaId: p.areaId,
            headingId: p.headingId,
            status: p.status,
            start: p.start,
            scheduledDate: p.scheduledDate,
            dueDate: p.dueDate,
            nextReviewDate: p.nextReviewDate,
            taskTotalCount: p.taskTotalCount,
            taskCompletedCount: p.taskCompletedCount,
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'get_project',
      label: 'Get project detail',
      description: 'Get one project by id, including its headings and tasks.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String({ description: 'Project id' }) }),
      execute: async (params) => {
        const project = await deps.projects.findOne(userId, params.id);
        const headings = await deps.projectHeadings.findAll(userId, params.id, true);
        const tasks = await deps.tasks.findAll(userId, { projectId: params.id, completed: true });
        return {
          project: compact({
            id: project.id,
            title: project.title,
            notes: project.notes,
            areaId: project.areaId,
            headingId: project.headingId,
            status: project.status,
            start: project.start,
            scheduledDate: project.scheduledDate,
            dueDate: project.dueDate,
            repeatRule: project.repeatRule,
            nextReviewDate: project.nextReviewDate,
            reviewInterval: project.reviewInterval,
          }),
          headings: headings.map((h) => compact({ id: h.id, title: h.title, status: h.status })),
          tasks: tasks.map((t) =>
            compact({
              id: t.id,
              title: t.title,
              headingId: t.headingId,
              status: t.status,
              scheduledDate: t.scheduledDate,
              blockedByIds: t.blockedByIds?.length ? t.blockedByIds : undefined,
            }),
          ),
        };
      },
    }),
    defineSharedTool({
      name: 'create_project',
      label: 'Create project',
      description:
        'Create a new project, optionally inside an area/area heading, with dates, tags, or review settings.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        title: Type.String(),
        notes: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        headingId: Type.Optional(Type.String()),
        start: Type.Optional(projectStartSchema),
        scheduledDate: Type.Optional(Type.String()),
        dueDate: Type.Optional(Type.String()),
        tagIds: Type.Optional(Type.Array(Type.String())),
        reviewInterval: Type.Optional(reviewIntervalSchema),
        nextReviewDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
      }),
      execute: async (params) => {
        const project = await deps.projects.create(userId, {
          title: params.title,
          notes: params.notes,
          areaId: params.areaId,
          headingId: params.headingId,
          start: params.start as Start | undefined,
          scheduledDate: params.scheduledDate,
          dueDate: params.dueDate,
          ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
          ...(params.reviewInterval !== undefined ? { reviewInterval: params.reviewInterval } : {}),
          ...(params.nextReviewDate !== undefined ? { nextReviewDate: params.nextReviewDate } : {}),
        });
        return compact({ id: project.id, title: project.title, start: project.start });
      },
    }),
    defineSharedTool({
      name: 'update_project',
      label: 'Update project',
      description:
        'Rename a project, edit notes, change dates, tags, repeat rule, review schedule, or move it to another area/area heading (null clears).',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        title: Type.Optional(Type.String()),
        notes: Type.Optional(Type.String()),
        areaId: Type.Optional(
          Type.Union([Type.String({ description: 'Target area id' }), Type.Null()]),
        ),
        headingId: Type.Optional(
          Type.Union([Type.String({ description: 'Target area heading id' }), Type.Null()]),
        ),
        start: Type.Optional(projectStartSchema),
        scheduledDate: Type.Optional(
          Type.Union([Type.String({ description: 'ISO date' }), Type.Null()]),
        ),
        dueDate: Type.Optional(
          Type.Union([Type.String({ description: 'ISO date' }), Type.Null()]),
        ),
        tagIds: Type.Optional(Type.Array(Type.String())),
        repeatRule: Type.Optional(Type.Union([repeatRuleSchema, Type.Null()])),
        reviewInterval: Type.Optional(reviewIntervalSchema),
        nextReviewDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
      }),
      execute: async (params) => {
        const repeatRule =
          params.repeatRule == null ? params.repeatRule : parseRepeatRuleParam(params.repeatRule);
        if (repeatRule) {
          const scheduledDate =
            params.start === 'SOMEDAY'
              ? null
              : params.scheduledDate !== undefined
                ? params.scheduledDate
                : (await deps.projects.findOne(userId, params.id)).scheduledDate;
          if (!scheduledDate) throw new Error(PROJECT_REPEAT_NEEDS_DATE);
        }
        const project = await deps.projects.update(userId, params.id, {
          title: params.title,
          notes: params.notes,
          areaId: params.areaId,
          headingId: params.headingId,
          start: params.start as Start | undefined,
          scheduledDate: params.scheduledDate,
          dueDate: params.dueDate,
          ...(params.tagIds !== undefined ? { tagIds: params.tagIds } : {}),
          ...(params.repeatRule !== undefined ? { repeatRule } : {}),
          ...(params.reviewInterval !== undefined ? { reviewInterval: params.reviewInterval } : {}),
          ...(params.nextReviewDate !== undefined ? { nextReviewDate: params.nextReviewDate } : {}),
        });
        return compact({
          id: project.id,
          title: project.title,
          repeatRule: params.repeatRule !== undefined ? project.repeatRule : undefined,
        });
      },
    }),
    defineSharedTool({
      name: 'complete_project',
      label: 'Complete project',
      description:
        'Mark a project as completed (optionally settling remaining active tasks as completed or cancelled), or reopen it with completed=false.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        completed: Type.Optional(Type.Boolean()),
        settleRemaining: Type.Optional(
          Type.Union([Type.Literal('completed'), Type.Literal('cancelled')]),
        ),
      }),
      execute: async (params) => {
        const project =
          params.completed === false
            ? await deps.projects.uncomplete(userId, params.id)
            : params.settleRemaining
              ? await deps.projects.complete(userId, params.id, {
                  settleRemaining: params.settleRemaining,
                })
              : await deps.projects.complete(userId, params.id);
        return compact({ id: project.id, status: project.status });
      },
    }),
    defineSharedTool({
      name: 'delete_project',
      label: 'Delete project (to trash)',
      description:
        'Soft-delete a project: it and its tasks move to the trash and stay restorable (see restore_project).',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const result = await deps.projects.remove(userId, params.id);
        return { id: result.id, trashedAt: result.trashedAt };
      },
    }),
    defineSharedTool({
      name: 'restore_project',
      label: 'Restore project from trash',
      description: 'Restore a soft-deleted project from the trash.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.projects.restore(userId, params.id);
        return { id: params.id, restored: true };
      },
    }),
    defineSharedTool({
      name: 'reorder_projects',
      label: 'Reorder projects',
      description:
        'Set the manual sort order of projects by passing their ids in the desired order (first id becomes the topmost project). Fetch ids first with list_projects.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        orderedIds: Type.Array(Type.String(), { description: 'Project ids in the new order' }),
      }),
      execute: async (params) => {
        await deps.projects.reorder(userId, params.orderedIds);
        return { reordered: params.orderedIds.length };
      },
    }),
    defineSharedTool({
      name: 'duplicate_project',
      label: 'Duplicate project',
      description:
        'Duplicate a project along with its headings, non-trashed tasks and subtasks as a new independent active project.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const copy = await deps.projects.duplicate(userId, params.id);
        return compact({ id: copy.id, title: copy.title, start: copy.start });
      },
    }),
    defineSharedTool({
      name: 'next_copy_project',
      label: 'Create next repeat copy of project',
      description:
        'Derive the next Repeat Project Instance of an active repeating project ahead of time, leaving the source project intact.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const next = await deps.projects.nextCopy(userId, params.id);
        return compact({
          id: next.id,
          title: next.title,
          scheduledDate: next.scheduledDate,
          repeatSourceId: next.repeatSourceId,
        });
      },
    }),
    defineSharedTool({
      name: 'skip_project',
      label: 'Skip project repeat occurrence',
      description:
        'Skip the current occurrence of a repeating project, advancing the project and its active tasks to the next occurrence date.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        try {
          const project = await deps.projects.skip(userId, params.id);
          return compact({
            id: project.id,
            title: project.title,
            scheduledDate: project.scheduledDate,
            status: project.status,
          });
        } catch (error) {
          if (error instanceof ConflictException) {
            const reason = SKIP_BLOCK_MESSAGES[error.message] ?? error.message;
            throw new Error(`Cannot skip this project occurrence: ${reason}.`, { cause: error });
          }
          throw error;
        }
      },
    }),
  ];
}
