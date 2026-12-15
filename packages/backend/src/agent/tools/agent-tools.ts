import { Type } from 'typebox';
import { ConflictException, Injectable } from '@nestjs/common';
import { normalizeRepeatRule } from '@taskora/engine';
import { Start, TaskStatus, type RepeatRule } from '@taskora/shared';

import { TasksService } from '../../tasks/tasks.service';
import { ProjectsService } from '../../projects/projects.service';
import { AreasService } from '../../areas/areas.service';
import { TagsService } from '../../tags/tags.service';
import { SubtasksService } from '../../subtasks/subtasks.service';
import { ProjectHeadingsService } from '../../project-headings/project-headings.service';
import { FeedService } from '../../feed/feed.service';
import {
  defineTool,
  compact,
  textResult,
  summarizeList,
  type TaskoraAgentTool,
} from './taskora-tool';

/**
 * Builds the Agent tool set for one user. Every tool closes over the request
 * user's `userId` and delegates to the existing services, so cross-user access
 * is impossible no matter what arguments the model produces.
 *
 * Only irreversible operations carry `destructive: true` and go through the
 * approval interceptor: `empty_trash` (permanent delete), `delete_area`
 * (hard delete) and `delete_project_heading` (hard delete). Soft deletes
 * (delete_task / delete_project → trash, restorable) and reversible
 * structure changes (create/update area/project/heading) run without an
 * approval card to keep the approval signal meaningful.
 */

const LIST_LIMIT = 40;

const taskViewSchema = Type.Union([
  Type.Literal('inbox'),
  Type.Literal('today'),
  Type.Literal('upcoming'),
  Type.Literal('anytime'),
  Type.Literal('someday'),
  Type.Literal('trash'),
  Type.Literal('logbook'),
]);

const startSchema = Type.Union(
  [Type.Literal('INBOX'), Type.Literal('ANYTIME'), Type.Literal('SOMEDAY')],
  {
    description:
      'Where the item lives: INBOX (tasks only, not yet organized), ANYTIME (can be started any time; a scheduledDate makes it Today/Upcoming), SOMEDAY (on hold, clears the date). Setting a scheduledDate implies ANYTIME.',
  },
);

const projectStartSchema = Type.Union([Type.Literal('ANYTIME'), Type.Literal('SOMEDAY')], {
  description: 'ANYTIME (active; a scheduledDate defers it) or SOMEDAY (on hold, clears the date).',
});

const repeatRuleSchema = Type.Object(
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
      'Repeat rule: when the task is completed, the next occurrence is created automatically. Requires the task to have a scheduledDate.',
  },
);

/** 模型给的规则 → 规范形；非法时抛出可读错误让模型自行更正。 */
function parseRepeatRuleParam(value: unknown): RepeatRule {
  const rule = normalizeRepeatRule({ anchor: 'scheduled', ...(value as object) });
  if (!rule) {
    throw new Error(
      'Invalid repeatRule: unit must be day/week/month/year, interval an integer from 1 to 999, weekdays integers 0-6 (unit week only), monthDays integers 1-31 (unit month only), anchor "scheduled" or "completion".',
    );
  }
  return rule;
}

const REPEAT_NEEDS_DATE =
  'repeatRule requires the task to be scheduled on a date: pass a scheduledDate.';

/** 跳过本次不可用的原因 → 给模型的解释（RepeatSkipBlock）。 */
const SKIP_BLOCK_MESSAGES: Record<string, string> = {
  'not-repeating': 'the task has no repeat rule or is not scheduled on a date',
  'not-active': 'the task is completed, cancelled or in the trash',
  'no-next': 'the repeat rule has ended (until date reached); there is no next occurrence',
  'next-exists': 'the next occurrence already exists as a separate task',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools are a heterogeneous set by design
export type AnyAgentTool = TaskoraAgentTool<any>;

/**
 * Read-only tools are named `list_*` / `get_*` / `search*`; every other
 * tool mutates the user's data. The runtime uses this to emit `data_changed`
 * SSE events so clients can refetch their domain caches.
 */
const READ_ONLY_TOOL_NAME = /^(list_|get_|search)/;

export function isReadOnlyToolName(name: string): boolean {
  return READ_ONLY_TOOL_NAME.test(name);
}

@Injectable()
export class AgentToolsService {
  constructor(
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly areas: AreasService,
    private readonly tags: TagsService,
    private readonly subtasks: SubtasksService,
    private readonly projectHeadings: ProjectHeadingsService,
    private readonly feed: FeedService,
  ) {}

  /**
   * Best-effort resolution of entity ids in tool-call args to entity titles,
   * for the approval card snapshot (show names, not database ids). Ids that
   * match nothing are simply left out.
   */
  async resolveCallLabels(
    userId: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, string>> {
    const ids = new Set<string>();
    for (const [key, value] of Object.entries(args)) {
      if ((key === 'tagIds' || key === 'blockedByIds') && Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string') ids.add(item);
        }
      } else if ((key === 'id' || /Id$/.test(key)) && typeof value === 'string') {
        ids.add(value);
      }
    }
    if (ids.size === 0) return {};

    const labels: Record<string, string> = {};
    await Promise.all(
      [...ids].map(async (id) => {
        // The `id` arg is ambiguous across entity types: try each service in
        // turn and keep the first hit.
        const lookups: Array<() => Promise<{ title?: string | null }>> = [
          () => this.projectHeadings.findOne(userId, id),
          () => this.areas.findOne(userId, id),
          () => this.projects.findOne(userId, id),
          () => this.tasks.findOne(userId, id),
          () => this.tags.findOne(userId, id),
        ];
        for (const lookup of lookups) {
          try {
            const found = await lookup();
            if (found.title) labels[id] = found.title;
            return;
          } catch {
            // not this entity type; try the next
          }
        }
      }),
    );
    return labels;
  }

  /** Tool set bound to a single user. */
  build(userId: string): AnyAgentTool[] {
    return [
      // ---------------------------------------------------------------- read
      defineTool({
        name: 'list_areas',
        label: 'List areas',
        description:
          'List all areas (top-level life/work domains) of the user. Each area may hold projects and tasks.',
        parameters: Type.Object({}),
        execute: async () => {
          const areas = await this.areas.findAll(userId);
          return textResult(
            summarizeList(areas, LIST_LIMIT, (a) => compact({ id: a.id, title: a.title })),
          );
        },
      }),
      defineTool({
        name: 'list_projects',
        label: 'List projects',
        description:
          'List all active projects with their area, status, task counts and dates. Does not include trashed projects.',
        parameters: Type.Object({}),
        execute: async () => {
          const projects = await this.projects.findAll(userId);
          return textResult(
            summarizeList(projects, LIST_LIMIT, (p) =>
              compact({
                id: p.id,
                title: p.title,
                areaId: p.areaId,
                status: p.status,
                start: p.start,
                scheduledDate: p.scheduledDate,
                dueDate: p.dueDate,
                taskTotalCount: p.taskTotalCount,
                taskCompletedCount: p.taskCompletedCount,
              }),
            ),
          );
        },
      }),
      defineTool({
        name: 'get_project',
        label: 'Get project detail',
        description: 'Get one project by id, including its headings and tasks.',
        parameters: Type.Object({ id: Type.String({ description: 'Project id' }) }),
        execute: async (_id, params) => {
          const project = await this.projects.findOne(userId, params.id);
          const headings = await this.projectHeadings.findAll(userId, params.id, true);
          const tasks = await this.tasks.findAll(userId, { projectId: params.id, completed: true });
          return textResult({
            project: compact({
              id: project.id,
              title: project.title,
              notes: project.notes,
              areaId: project.areaId,
              status: project.status,
              start: project.start,
              scheduledDate: project.scheduledDate,
              dueDate: project.dueDate,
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
          });
        },
      }),
      defineTool({
        name: 'list_tasks',
        label: 'List tasks',
        description:
          'List tasks, optionally filtered by a bucket view (inbox/today/upcoming/anytime/someday/trash/logbook), by project, by area, or by free-text query.',
        parameters: Type.Object({
          view: Type.Optional(taskViewSchema),
          projectId: Type.Optional(Type.String()),
          areaId: Type.Optional(Type.String()),
          q: Type.Optional(Type.String({ description: 'Free-text search in title and notes' })),
          includeCompleted: Type.Optional(
            Type.Boolean({
              description: 'Also return completed and cancelled tasks (default false)',
            }),
          ),
        }),
        execute: async (_id, params) => {
          const items = await this.tasks.findAll(userId, {
            view: params.view,
            projectId: params.projectId,
            areaId: params.areaId,
            q: params.q,
            completed: params.includeCompleted ?? false,
          });
          return textResult(
            summarizeList(items, LIST_LIMIT, (t) =>
              compact({
                id: t.id,
                title: t.title,
                projectId: t.projectId,
                areaId: t.areaId,
                start: t.start,
                scheduledDate: t.scheduledDate,
                dueDate: t.dueDate,
                repeatRule: t.repeatRule,
                status: t.status,
                tags: t.tags?.map((tag) => tag.title),
                blockedByIds: t.blockedByIds?.length ? t.blockedByIds : undefined,
              }),
            ),
          );
        },
      }),
      defineTool({
        name: 'get_task',
        label: 'Get task detail',
        description: 'Get one task by id, including notes, dates, tags and subtasks.',
        parameters: Type.Object({ id: Type.String({ description: 'Task id' }) }),
        execute: async (_id, params) => {
          const task = await this.tasks.findOne(userId, params.id);
          return textResult(
            compact({
              id: task.id,
              title: task.title,
              notes: task.notes,
              projectId: task.projectId,
              areaId: task.areaId,
              start: task.start,
              scheduledDate: task.scheduledDate,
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
            }),
          );
        },
      }),
      defineTool({
        name: 'list_tags',
        label: 'List tags',
        description:
          'List all tags of the user (with color). Tags nest: parentId is the parent tag (absent for top-level tags). Filtering by a tag also matches its descendants.',
        parameters: Type.Object({}),
        execute: async () => {
          const tags = await this.tags.findAll(userId);
          return textResult({
            tags: tags.map((t) =>
              compact({ id: t.id, title: t.title, color: t.color, parentId: t.parentId }),
            ),
          });
        },
      }),
      defineTool({
        name: 'list_feed',
        label: 'List feed view',
        description:
          'List a combined feed of tasks and projects for a view: today, upcoming, anytime, someday, inbox, logbook (completed and cancelled) or trash (soft-deleted, restorable).',
        parameters: Type.Object({
          view: Type.Union([
            Type.Literal('today'),
            Type.Literal('upcoming'),
            Type.Literal('anytime'),
            Type.Literal('someday'),
            Type.Literal('inbox'),
            Type.Literal('logbook'),
            Type.Literal('trash'),
          ]),
        }),
        execute: async (_id, params) => {
          const items = await this.feed.findAll(userId, params.view);
          return textResult(
            summarizeList(items, LIST_LIMIT, (i) =>
              compact({
                type: i.type,
                id: i.id,
                title: i.title,
                scheduledDate: 'scheduledDate' in i ? i.scheduledDate : undefined,
                repeatRule: 'repeatRule' in i ? i.repeatRule : undefined,
                status: 'status' in i ? i.status : undefined,
              }),
            ),
          );
        },
      }),
      defineTool({
        name: 'search',
        label: 'Search tasks and projects',
        description:
          'Full-text search across task titles/notes and project titles/notes. Returns matching non-trashed tasks (active, completed and cancelled) and projects (including completed). Trashed items are not searchable; use list_tasks with view=trash instead.',
        parameters: Type.Object({ q: Type.String({ description: 'Search query' }) }),
        execute: async (_id, params) => {
          const [taskResults, projects] = await Promise.all([
            this.tasks.findAll(userId, { q: params.q, completed: true }),
            this.projects.findAll(userId),
          ]);
          const needle = params.q.toLowerCase();
          return textResult({
            tasks: summarizeList(taskResults, LIST_LIMIT, (t) =>
              compact({ id: t.id, title: t.title, projectId: t.projectId }),
            ),
            projects: summarizeList(
              projects.filter(
                (p) =>
                  p.title.toLowerCase().includes(needle) ||
                  (p.notes ?? '').toLowerCase().includes(needle),
              ),
              LIST_LIMIT,
              (p) => compact({ id: p.id, title: p.title, areaId: p.areaId }),
            ),
          });
        },
      }),

      // ---------------------------------------------------------------- write
      defineTool({
        name: 'create_task',
        label: 'Create task',
        description:
          'Create a new task. Pass scheduledDate (ISO date) to schedule it, or start SOMEDAY for someday; start ANYTIME keeps an unassigned task out of the inbox. Assigning a project and/or area also moves it out of the inbox. tagIds attaches existing tags. blockedByIds sets predecessor task ids that block this task. repeatRule makes it a repeating task (requires scheduledDate).',
        parameters: Type.Object({
          title: Type.String(),
          notes: Type.Optional(Type.String()),
          start: Type.Optional(startSchema),
          scheduledDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD)' })),
          dueDate: Type.Optional(Type.String({ description: 'ISO date (YYYY-MM-DD) deadline' })),
          projectId: Type.Optional(Type.String()),
          areaId: Type.Optional(Type.String()),
          tagIds: Type.Optional(Type.Array(Type.String())),
          blockedByIds: Type.Optional(
            Type.Array(Type.String(), { description: 'Predecessor task ids that block this task' }),
          ),
          repeatRule: Type.Optional(repeatRuleSchema),
        }),
        execute: async (_id, params) => {
          const repeatRule =
            params.repeatRule !== undefined ? parseRepeatRuleParam(params.repeatRule) : undefined;
          if (repeatRule && (params.start === 'SOMEDAY' || !params.scheduledDate)) {
            throw new Error(REPEAT_NEEDS_DATE);
          }
          let task = await this.tasks.create(userId, {
            title: params.title,
            notes: params.notes,
            start: params.start as Start | undefined,
            scheduledDate: params.scheduledDate,
            dueDate: params.dueDate,
            projectId: params.projectId,
            areaId: params.areaId,
            tagIds: params.tagIds,
            blockedByIds: params.blockedByIds,
          });
          // 新建不带规则（与 UI 同一口径）：规则作为随后的一次更新写入
          if (repeatRule) task = await this.tasks.update(userId, task.id, { repeatRule });
          return textResult(
            compact({
              id: task.id,
              title: task.title,
              start: task.start,
              repeatRule: repeatRule ? task.repeatRule : undefined,
            }),
          );
        },
      }),
      defineTool({
        name: 'update_task',
        label: 'Update task',
        description:
          'Update a task: rename, edit notes, change dates (scheduledDate/dueDate; scheduledDate null with start ANYTIME clears the schedule), move it to the inbox (start INBOX, which also clears project, area and schedule) or to someday (start SOMEDAY), move it to another project or area (null clears), complete/reopen, cancel/uncancel, set its tags (tagIds replaces all tags), set its predecessor dependencies (blockedByIds replaces all predecessors), set or clear (null) its repeat rule, or skip the current occurrence of a repeating task (skipOccurrence moves it to the next date without completing it).',
        parameters: Type.Object({
          id: Type.String(),
          title: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String()),
          start: Type.Optional(startSchema),
          scheduledDate: Type.Optional(
            Type.Union([Type.String({ description: 'ISO date (YYYY-MM-DD)' }), Type.Null()]),
          ),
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
                'true skips this occurrence of a repeating task: moves it to the next occurrence date (missed ones are skipped too) and resets its subtasks. Not a completion; nothing goes to the logbook. If this is the last occurrence (the until date is reached), skipping cancels the task instead and the repeat ends.',
            }),
          ),
        }),
        execute: async (_id, params) => {
          const repeatRule =
            params.repeatRule == null ? params.repeatRule : parseRepeatRuleParam(params.repeatRule);
          if (repeatRule) {
            const scheduledDate =
              params.start === 'SOMEDAY' || params.start === 'INBOX'
                ? null
                : params.scheduledDate !== undefined
                  ? params.scheduledDate
                  : (await this.tasks.findOne(userId, params.id)).scheduledDate;
            if (!scheduledDate) throw new Error(REPEAT_NEEDS_DATE);
          }
          if (params.completed !== undefined) {
            if (params.completed) {
              await this.tasks.complete(userId, params.id);
            } else {
              await this.tasks.uncomplete(userId, params.id);
            }
          }
          if (params.cancelled !== undefined) {
            if (params.cancelled) {
              await this.tasks.cancel(userId, params.id);
            } else {
              await this.tasks.uncancel(userId, params.id);
            }
          }
          let task = await this.tasks.update(userId, params.id, {
            title: params.title,
            notes: params.notes,
            start: params.start as Start | undefined,
            scheduledDate: params.scheduledDate,
            dueDate: params.dueDate,
            projectId: params.projectId,
            areaId: params.areaId,
            tagIds: params.tagIds,
            blockedByIds: params.blockedByIds,
            repeatRule,
          });
          // 跳过放在字段更新之后：同一次调用里改的规则 / 日期先生效
          if (params.skipOccurrence) {
            try {
              task = await this.tasks.skip(userId, params.id);
            } catch (error) {
              if (error instanceof ConflictException) {
                const reason = SKIP_BLOCK_MESSAGES[error.message] ?? error.message;
                throw new Error(`Cannot skip this occurrence: ${reason}.`, { cause: error });
              }
              throw error;
            }
          }
          return textResult(
            compact({
              id: task.id,
              title: task.title,
              start: task.start,
              scheduledDate: params.skipOccurrence ? task.scheduledDate : undefined,
              status: params.skipOccurrence ? task.status : undefined,
              repeatRule: params.repeatRule !== undefined ? task.repeatRule : undefined,
            }),
          );
        },
      }),
      defineTool({
        name: 'create_subtask',
        label: 'Create subtask',
        description: 'Add a subtask (checklist step) to an existing task.',
        parameters: Type.Object({
          taskId: Type.String(),
          title: Type.String(),
        }),
        execute: async (_id, params) => {
          const subtask = await this.subtasks.create(userId, params.taskId, {
            title: params.title,
          });
          return textResult(
            compact({ id: subtask.id, title: subtask.title, taskId: subtask.taskId }),
          );
        },
      }),
      defineTool({
        name: 'complete_subtask',
        label: 'Complete subtask',
        description:
          'Mark a subtask as completed, cancel it (gives up on it, reversible), or reopen it with completed=false / cancelled=false.',
        parameters: Type.Object({
          id: Type.String(),
          completed: Type.Optional(
            Type.Boolean({ description: 'true completes the subtask, false reopens it' }),
          ),
          cancelled: Type.Optional(
            Type.Boolean({
              description:
                'true cancels the subtask (gives up on it, reversible), false uncancels it',
            }),
          ),
        }),
        execute: async (_id, params) => {
          let subtask: Awaited<ReturnType<SubtasksService['complete']>>;
          if (params.cancelled !== undefined) {
            subtask = params.cancelled
              ? await this.subtasks.cancel(userId, params.id)
              : await this.subtasks.uncancel(userId, params.id);
          } else {
            subtask = await this.subtasks.update(userId, params.id, {
              status: (params.completed ?? true) ? TaskStatus.COMPLETED : TaskStatus.ACTIVE,
            });
          }
          return textResult(
            compact({ id: subtask.id, title: subtask.title, status: subtask.status }),
          );
        },
      }),
      defineTool({
        name: 'create_tag',
        label: 'Create tag',
        description:
          'Create a new tag, optionally with a hex color (e.g. #3B82F6) and a parent tag to nest it under. Use the returned id in task/project tagIds.',
        parameters: Type.Object({
          title: Type.String(),
          color: Type.Optional(Type.String()),
          parentId: Type.Optional(Type.String({ description: 'Parent tag id' })),
        }),
        execute: async (_id, params) => {
          const tag = await this.tags.create(userId, {
            title: params.title,
            color: params.color,
            parentId: params.parentId,
          });
          return textResult(
            compact({ id: tag.id, title: tag.title, color: tag.color, parentId: tag.parentId }),
          );
        },
      }),
      defineTool({
        name: 'update_tag',
        label: 'Update tag',
        description:
          'Rename a tag, change its color, or move it under another tag (parentId; null makes it top-level). A tag cannot be moved inside its own descendants. Reversible: edit again later.',
        parameters: Type.Object({
          id: Type.String(),
          title: Type.Optional(Type.String()),
          color: Type.Optional(Type.String()),
          parentId: Type.Optional(
            Type.Union([Type.String({ description: 'Parent tag id' }), Type.Null()]),
          ),
        }),
        execute: async (_id, params) => {
          const tag = await this.tags.update(userId, params.id, {
            title: params.title,
            color: params.color,
            parentId: params.parentId,
          });
          return textResult(
            compact({ id: tag.id, title: tag.title, color: tag.color, parentId: tag.parentId }),
          );
        },
      }),
      defineTool({
        name: 'restore_task',
        label: 'Restore task from trash',
        description: 'Restore a soft-deleted task from the trash back to its previous place.',
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          await this.tasks.restore(userId, params.id);
          return textResult({ id: params.id, restored: true });
        },
      }),
      defineTool({
        name: 'restore_project',
        label: 'Restore project from trash',
        description: 'Restore a soft-deleted project from the trash.',
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          await this.projects.restore(userId, params.id);
          return textResult({ id: params.id, restored: true });
        },
      }),

      // -------------------------------------------------------------- reorder
      defineTool({
        name: 'reorder_tasks',
        label: 'Reorder tasks',
        description:
          'Set the manual sort order of tasks by passing their ids in the desired order (first id becomes the topmost task). Only changes ordering; titles, dates and assignments stay untouched. Fetch ids first with list_tasks.',
        parameters: Type.Object({
          orderedIds: Type.Array(Type.String(), { description: 'Task ids in the new order' }),
        }),
        execute: async (_id, params) => {
          await this.tasks.reorder(userId, params.orderedIds);
          return textResult({ reordered: params.orderedIds.length });
        },
      }),
      defineTool({
        name: 'reorder_projects',
        label: 'Reorder projects',
        description:
          'Set the manual sort order of projects by passing their ids in the desired order (first id becomes the topmost project). Fetch ids first with list_projects.',
        parameters: Type.Object({
          orderedIds: Type.Array(Type.String(), { description: 'Project ids in the new order' }),
        }),
        execute: async (_id, params) => {
          await this.projects.reorder(userId, params.orderedIds);
          return textResult({ reordered: params.orderedIds.length });
        },
      }),
      defineTool({
        name: 'reorder_areas',
        label: 'Reorder areas',
        description:
          'Set the manual sort order of areas by passing their ids in the desired order (first id becomes the topmost area). Fetch ids first with list_areas.',
        parameters: Type.Object({
          orderedIds: Type.Array(Type.String(), { description: 'Area ids in the new order' }),
        }),
        execute: async (_id, params) => {
          await this.areas.reorder(userId, params.orderedIds);
          return textResult({ reordered: params.orderedIds.length });
        },
      }),
      defineTool({
        name: 'reorder_subtasks',
        label: 'Reorder subtasks',
        description:
          'Set the order of all subtasks of one task by passing the subtask ids in the desired order. Fetch ids first with get_task.',
        parameters: Type.Object({
          taskId: Type.String(),
          orderedIds: Type.Array(Type.String(), { description: 'Subtask ids in the new order' }),
        }),
        execute: async (_id, params) => {
          await this.subtasks.reorder(userId, params.taskId, params.orderedIds);
          return textResult({ taskId: params.taskId, reordered: params.orderedIds.length });
        },
      }),
      defineTool({
        name: 'reorder_project_layout',
        label: 'Reorder heading layout',
        description:
          'Reorder headings, tasks, and (for an area) projects inside a project or an area: sets the order of its headings and which items sit under which heading. Provide exactly one of projectId or areaId. The payload must cover the container EXACTLY: every active heading appears once as a group (group order = heading order) and every visible direct task (active, not trashed) appears exactly once either in a group or in ungroupedTaskIds; when reordering area projects, provide ungroupedProjectIds and each group projectIds covering every active non-trashed project in the area. Nothing is deleted and the order can be changed again at any time.',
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
        execute: async (_id, params) => {
          await this.projectHeadings.reorder(userId, {
            projectId: params.projectId,
            areaId: params.areaId,
            ungroupedTaskIds: params.ungroupedTaskIds,
            ungroupedProjectIds: params.ungroupedProjectIds,
            groups: params.groups,
          });
          return textResult(
            compact({
              projectId: params.projectId,
              areaId: params.areaId,
              headings: params.groups.length,
              ungroupedTasks: params.ungroupedTaskIds.length,
              groupedTasks: params.groups.reduce((sum, group) => sum + group.taskIds.length, 0),
            }),
          );
        },
      }),

      // ---------------------------------------------------------- dangerous
      // Only irreversible operations land here; everything above is either
      // read-only or reversible (soft delete / re-editable structure /
      // reorder).
      defineTool({
        name: 'delete_task',
        label: 'Delete task (to trash)',
        description:
          'Soft-delete a task: it moves to the trash and stays restorable (see restore_task).',
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          const result = await this.tasks.remove(userId, params.id);
          return textResult({ id: result.id, trashedAt: result.trashedAt });
        },
      }),
      defineTool({
        name: 'delete_project',
        label: 'Delete project (to trash)',
        description:
          'Soft-delete a project: it and its tasks move to the trash and stay restorable (see restore_project).',
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          const result = await this.projects.remove(userId, params.id);
          return textResult({ id: result.id, trashedAt: result.trashedAt });
        },
      }),
      defineTool({
        name: 'empty_trash',
        label: 'Empty trash',
        description:
          'Permanently delete all trashed tasks and projects. This cannot be undone. Destructive: needs user approval.',
        destructive: true,
        parameters: Type.Object({}),
        execute: async () => {
          const result = await this.feed.emptyTrash(userId);
          return textResult(result);
        },
      }),
      defineTool({
        name: 'create_area',
        label: 'Create area',
        description:
          'Create a new top-level area. Areas organize projects and tasks. Reversible: the area can be renamed or deleted later.',
        parameters: Type.Object({
          title: Type.String(),
          notes: Type.Optional(Type.String()),
        }),
        execute: async (_id, params) => {
          const area = await this.areas.create(userId, {
            title: params.title,
            notes: params.notes,
          });
          return textResult(compact({ id: area.id, title: area.title }));
        },
      }),
      defineTool({
        name: 'update_area',
        label: 'Update area',
        description: 'Rename an area or change its notes. Reversible: edit again later.',
        parameters: Type.Object({
          id: Type.String(),
          title: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String()),
        }),
        execute: async (_id, params) => {
          const area = await this.areas.update(userId, params.id, {
            title: params.title,
            notes: params.notes,
          });
          return textResult(compact({ id: area.id, title: area.title }));
        },
      }),
      defineTool({
        name: 'delete_area',
        label: 'Delete area',
        description:
          'Permanently delete an area (hard delete, cannot be undone). Its projects and tasks are moved to the Trash. Destructive: needs user approval.',
        destructive: true,
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          await this.areas.remove(userId, params.id);
          return textResult({ id: params.id, deleted: true });
        },
      }),
      defineTool({
        name: 'create_project',
        label: 'Create project',
        description:
          'Create a new project, optionally inside an area. Reversible: the project can be edited or deleted later.',
        parameters: Type.Object({
          title: Type.String(),
          notes: Type.Optional(Type.String()),
          areaId: Type.Optional(Type.String()),
          headingId: Type.Optional(Type.String()),
          start: Type.Optional(projectStartSchema),
          scheduledDate: Type.Optional(Type.String()),
          dueDate: Type.Optional(Type.String()),
        }),
        execute: async (_id, params) => {
          const project = await this.projects.create(userId, {
            title: params.title,
            notes: params.notes,
            areaId: params.areaId,
            headingId: params.headingId,
            start: params.start as Start | undefined,
            scheduledDate: params.scheduledDate,
            dueDate: params.dueDate,
          });
          return textResult(
            compact({ id: project.id, title: project.title, start: project.start }),
          );
        },
      }),
      defineTool({
        name: 'update_project',
        label: 'Update project',
        description:
          'Rename a project, edit notes, change dates or move it to another area (null clears). Reversible: edit again later.',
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
        }),
        execute: async (_id, params) => {
          const project = await this.projects.update(userId, params.id, {
            title: params.title,
            notes: params.notes,
            areaId: params.areaId,
            headingId: params.headingId,
            start: params.start as Start | undefined,
            scheduledDate: params.scheduledDate,
            dueDate: params.dueDate,
          });
          return textResult(compact({ id: project.id, title: project.title }));
        },
      }),
      defineTool({
        name: 'complete_project',
        label: 'Complete project',
        description: 'Mark a project as completed, or reopen it with completed=false.',
        parameters: Type.Object({
          id: Type.String(),
          completed: Type.Optional(Type.Boolean()),
        }),
        execute: async (_id, params) => {
          const project =
            params.completed === false
              ? await this.projects.uncomplete(userId, params.id)
              : await this.projects.complete(userId, params.id);
          return textResult(compact({ id: project.id, status: project.status }));
        },
      }),
      defineTool({
        name: 'create_project_heading',
        label: 'Create heading',
        description:
          'Create a static grouping heading inside a project or an area to organize its tasks. Provide exactly one of projectId or areaId. Reversible: the heading can be renamed or deleted later.',
        parameters: Type.Object({
          projectId: Type.Optional(Type.String()),
          areaId: Type.Optional(Type.String()),
          title: Type.String(),
        }),
        execute: async (_id, params) => {
          const heading = await this.projectHeadings.create(userId, {
            projectId: params.projectId,
            areaId: params.areaId,
            title: params.title,
          });
          return textResult(compact({ id: heading.id, title: heading.title }));
        },
      }),
      defineTool({
        name: 'update_project_heading',
        label: 'Update heading',
        description: 'Rename a heading. Reversible: edit again later.',
        parameters: Type.Object({
          id: Type.String(),
          title: Type.String(),
        }),
        execute: async (_id, params) => {
          const heading = await this.projectHeadings.update(userId, params.id, {
            title: params.title,
          });
          return textResult(
            compact({ id: heading?.id ?? params.id, title: heading?.title ?? params.title }),
          );
        },
      }),
      defineTool({
        name: 'delete_project_heading',
        label: 'Delete heading',
        description:
          'Permanently delete a heading (hard delete, cannot be undone). Its tasks are soft-deleted to the trash and stay restorable. Destructive: needs user approval.',
        destructive: true,
        parameters: Type.Object({ id: Type.String() }),
        execute: async (_id, params) => {
          await this.projectHeadings.remove(userId, params.id);
          return textResult({ id: params.id, deleted: true });
        },
      }),
    ];
  }
}
