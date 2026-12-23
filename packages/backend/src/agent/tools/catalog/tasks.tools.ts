import { ConflictException } from '@nestjs/common';
import { Type } from 'typebox';
import type { Start } from '@taskora/shared';
import { compact, summarizeList } from '../taskora-tool';
import {
  defineSharedTool,
  LIST_LIMIT,
  parseRepeatRuleParam,
  reminderTimeSchema,
  REPEAT_NEEDS_DATE,
  repeatRuleSchema,
  SKIP_BLOCK_MESSAGES,
  startSchema,
  taskViewSchema,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

export function buildTaskTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_tasks',
      label: 'List tasks',
      description:
        'List tasks, optionally filtered by a bucket or hidden list view (inbox/today/tomorrow/upcoming/anytime/someday/deadlines/repeating/trash/logbook), by project, by area, by tag, or by free-text query.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        view: Type.Optional(taskViewSchema),
        projectId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        tagId: Type.Optional(Type.String()),
        q: Type.Optional(Type.String({ description: 'Free-text search in title and notes' })),
        includeCompleted: Type.Optional(
          Type.Boolean({
            description: 'Also return completed and cancelled tasks (default false)',
          }),
        ),
      }),
      execute: async (params) => {
        const items = await deps.tasks.findAll(userId, {
          view: params.view,
          projectId: params.projectId,
          areaId: params.areaId,
          ...(params.tagId ? { tagId: params.tagId } : {}),
          q: params.q,
          completed: params.includeCompleted ?? false,
        });
        return summarizeList(items, LIST_LIMIT, (t) =>
          compact({
            id: t.id,
            title: t.title,
            projectId: t.projectId,
            areaId: t.areaId,
            start: t.start,
            scheduledDate: t.scheduledDate,
            reminderTime: t.reminderTime,
            dueDate: t.dueDate,
            repeatRule: t.repeatRule,
            status: t.status,
            tags: t.tags?.map((tag) => tag.title),
            blockedByIds: t.blockedByIds?.length ? t.blockedByIds : undefined,
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'get_task',
      label: 'Get task detail',
      description: 'Get one task by id, including notes, dates, reminder, tags, dependencies and subtasks.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String({ description: 'Task id' }) }),
      execute: async (params) => {
        const task = await deps.tasks.findOne(userId, params.id);
        return compact({
          id: task.id,
          title: task.title,
          notes: task.notes,
          projectId: task.projectId,
          headingId: task.headingId,
          areaId: task.areaId,
          start: task.start,
          scheduledDate: task.scheduledDate,
          reminderTime: task.reminderTime,
          dueDate: task.dueDate,
          repeatRule: task.repeatRule,
          status: task.status,
          completedAt: task.completedAt,
          trashedAt: task.trashedAt,
          tags: task.tags?.map((tag) => tag.title),
          blockedBy: task.blockedBy?.length
            ? task.blockedBy.map((dep) => compact({ id: dep.id, title: dep.title, status: dep.status }))
            : undefined,
          blocks: task.blocks?.length
            ? task.blocks.map((dep) => compact({ id: dep.id, title: dep.title, status: dep.status }))
            : undefined,
          subtasks: task.subtasks?.map((s) =>
            compact({ id: s.id, title: s.title, status: s.status }),
          ),
        });
      },
    }),
    defineSharedTool({
      name: 'create_task',
      label: 'Create task',
      description:
        'Create a new task. Pass scheduledDate (ISO date) to schedule it, or start SOMEDAY for someday; start ANYTIME keeps an unassigned task out of the inbox. Assigning a project and/or area also moves it out of the inbox. reminderTime (HH:mm) and repeatRule require scheduledDate. tagIds attaches existing tags; blockedByIds sets predecessor task ids.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        title: Type.String(),
        notes: Type.Optional(Type.String()),
        start: Type.Optional(startSchema),
        scheduledDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
        reminderTime: Type.Optional(reminderTimeSchema),
        dueDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD) deadline' })),
        projectId: Type.Optional(Type.String()),
        headingId: Type.Optional(Type.String()),
        areaId: Type.Optional(Type.String()),
        tagIds: Type.Optional(Type.Array(Type.String())),
        blockedByIds: Type.Optional(
          Type.Array(Type.String(), { description: 'Predecessor task ids that block this task' }),
        ),
        repeatRule: Type.Optional(repeatRuleSchema),
      }),
      execute: async (params) => {
        const repeatRule =
          params.repeatRule !== undefined ? parseRepeatRuleParam(params.repeatRule) : undefined;
        if (repeatRule && (params.start === 'SOMEDAY' || !params.scheduledDate)) {
          throw new Error(REPEAT_NEEDS_DATE);
        }
        let task = await deps.tasks.create(userId, {
          title: params.title,
          notes: params.notes,
          start: params.start as Start | undefined,
          scheduledDate: params.scheduledDate,
          ...(params.reminderTime !== undefined ? { reminderTime: params.reminderTime } : {}),
          dueDate: params.dueDate,
          projectId: params.projectId,
          ...(params.headingId !== undefined ? { headingId: params.headingId } : {}),
          areaId: params.areaId,
          tagIds: params.tagIds,
          blockedByIds: params.blockedByIds,
        });
        if (repeatRule) task = await deps.tasks.update(userId, task.id, { repeatRule });
        return compact({
          id: task.id,
          title: task.title,
          start: task.start,
          reminderTime: params.reminderTime !== undefined ? task.reminderTime : undefined,
          repeatRule: repeatRule ? task.repeatRule : undefined,
        });
      },
    }),
    defineSharedTool({
      name: 'update_task',
      label: 'Update task',
      description:
        'Update a task: rename, edit notes, change dates (scheduledDate/dueDate; scheduledDate null with start ANYTIME clears the schedule), set or clear reminderTime (HH:mm or null), move it to the inbox (start INBOX, which also clears project, area and schedule) or to someday (start SOMEDAY), move it to another project or area (null clears), complete/reopen, cancel/uncancel, set its tags (tagIds replaces all tags), set its predecessor dependencies (blockedByIds replaces all predecessors), set or clear (null) its repeat rule, or skip the current occurrence of a repeating task.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        title: Type.Optional(Type.String()),
        notes: Type.Optional(Type.String()),
        start: Type.Optional(startSchema),
        scheduledDate: Type.Optional(
          Type.Union([Type.String({ description: 'ISO date (YYYY-MM-DD)' }), Type.Null()]),
        ),
        reminderTime: Type.Optional(Type.Union([reminderTimeSchema, Type.Null()])),
        dueDate: Type.Optional(
          Type.Union([Type.String({ description: 'ISO date (YYYY-MM-DD)' }), Type.Null()]),
        ),
        projectId: Type.Optional(
          Type.Union([Type.String({ description: 'Target project id' }), Type.Null()]),
        ),
        areaId: Type.Optional(
          Type.Union([Type.String({ description: 'Target area id' }), Type.Null()]),
        ),
        completed: Type.Optional(
          Type.Boolean({ description: 'true completes the task, false reopens it' }),
        ),
        cancelled: Type.Optional(
          Type.Boolean({
            description: 'true cancels the task (gives up on it, reversible), false uncancels it',
          }),
        ),
        tagIds: Type.Optional(
          Type.Array(Type.String(), { description: 'Replaces all task tags' }),
        ),
        blockedByIds: Type.Optional(
          Type.Array(Type.String(), {
            description: 'Replaces all predecessor task ids that block this task',
          }),
        ),
        repeatRule: Type.Optional(Type.Union([repeatRuleSchema, Type.Null()])),
        skipOccurrence: Type.Optional(
          Type.Boolean({
            description:
              'true skips this occurrence of a repeating task: moves it to the next occurrence date (missed ones are skipped too) and resets its subtasks. Not a completion; nothing goes to the logbook.',
          }),
        ),
      }),
      execute: async (params) => {
        const repeatRule =
          params.repeatRule == null ? params.repeatRule : parseRepeatRuleParam(params.repeatRule);
        if (repeatRule) {
          const scheduledDate =
            params.start === 'SOMEDAY' || params.start === 'INBOX'
              ? null
              : params.scheduledDate !== undefined
                ? params.scheduledDate
                : (await deps.tasks.findOne(userId, params.id)).scheduledDate;
          if (!scheduledDate) throw new Error(REPEAT_NEEDS_DATE);
        }
        let task = await deps.tasks.update(userId, params.id, {
          title: params.title,
          notes: params.notes,
          start: params.start as Start | undefined,
          scheduledDate: params.scheduledDate,
          ...(params.reminderTime !== undefined ? { reminderTime: params.reminderTime } : {}),
          dueDate: params.dueDate,
          projectId: params.projectId,
          areaId: params.areaId,
          tagIds: params.tagIds,
          blockedByIds: params.blockedByIds,
          repeatRule,
        });
        if (params.completed !== undefined) {
          const settled = params.completed
            ? await deps.tasks.complete(userId, params.id)
            : await deps.tasks.uncomplete(userId, params.id);
          task = { ...task, ...settled };
        }
        if (params.cancelled !== undefined) {
          const settled = params.cancelled
            ? await deps.tasks.cancel(userId, params.id)
            : await deps.tasks.uncancel(userId, params.id);
          task = { ...task, ...settled };
        }
        if (params.skipOccurrence) {
          try {
            task = await deps.tasks.skip(userId, params.id);
          } catch (error) {
            if (error instanceof ConflictException) {
              const reason = SKIP_BLOCK_MESSAGES[error.message] ?? error.message;
              throw new Error(`Cannot skip this occurrence: ${reason}.`, { cause: error });
            }
            throw error;
          }
        }
        return compact({
          id: task.id,
          title: task.title,
          start: task.start,
          reminderTime: params.reminderTime !== undefined ? task.reminderTime : undefined,
          scheduledDate: params.skipOccurrence ? task.scheduledDate : undefined,
          status: params.skipOccurrence ? task.status : undefined,
          repeatRule: params.repeatRule !== undefined ? task.repeatRule : undefined,
        });
      },
    }),
    defineSharedTool({
      name: 'delete_task',
      label: 'Delete task (to trash)',
      description:
        'Soft-delete a task: it moves to the trash and stays restorable (see restore_task).',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const result = await deps.tasks.remove(userId, params.id);
        return { id: result.id, trashedAt: result.trashedAt };
      },
    }),
    defineSharedTool({
      name: 'restore_task',
      label: 'Restore task from trash',
      description: 'Restore a soft-deleted task from the trash back to its previous place.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.tasks.restore(userId, params.id);
        return { id: params.id, restored: true };
      },
    }),
    defineSharedTool({
      name: 'reorder_tasks',
      label: 'Reorder tasks',
      description:
        'Set the manual sort order of tasks by passing their ids in the desired order (first id becomes the topmost task). Only changes ordering; titles, dates and assignments stay untouched. Fetch ids first with list_tasks.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        orderedIds: Type.Array(Type.String(), { description: 'Task ids in the new order' }),
      }),
      execute: async (params) => {
        await deps.tasks.reorder(userId, params.orderedIds);
        return { reordered: params.orderedIds.length };
      },
    }),
    defineSharedTool({
      name: 'duplicate_task',
      label: 'Duplicate task',
      description:
        'Duplicate a task into an independent new active copy (copies title, notes, dates, reminder, repeat rule, assignment, tags and subtasks; resets status to ACTIVE).',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const copy = await deps.tasks.duplicate(userId, params.id);
        return compact({ id: copy.id, title: copy.title, start: copy.start });
      },
    }),
    defineSharedTool({
      name: 'next_copy_task',
      label: 'Create next repeat copy of task',
      description:
        'Derive the next Repeat Instance of an active repeating task ahead of time, leaving the source task intact.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const next = await deps.tasks.nextCopy(userId, params.id);
        return compact({
          id: next.id,
          title: next.title,
          scheduledDate: next.scheduledDate,
          repeatSourceId: next.repeatSourceId,
        });
      },
    }),
    defineSharedTool({
      name: 'convert_task_to_project',
      label: 'Convert task to project',
      description:
        'Convert a task into a new Project (its subtasks become tasks inside the new project; the original task is removed).',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        const project = await deps.tasks.convertToProject(userId, params.id);
        return compact({ id: project.id, title: project.title, areaId: project.areaId });
      },
    }),
  ];
}
