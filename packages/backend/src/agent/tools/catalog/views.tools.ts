import { Type } from 'typebox';
import { compact, summarizeList } from '../taskora-tool';
import {
  defineSharedTool,
  LIST_LIMIT,
  taskViewSchema,
  type AnySharedTool,
  type ToolCatalogDeps,
} from '../tool-definition';

export function buildViewTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'list_feed',
      label: 'List feed view',
      description:
        'List a combined feed of tasks and projects for a bucket or hidden list view: inbox, today, tomorrow, upcoming, anytime, someday, deadlines, repeating, logbook (completed and cancelled), or trash (soft-deleted, restorable).',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        view: taskViewSchema,
      }),
      execute: async (params) => {
        const items = await deps.feed.findAll(userId, params.view);
        return summarizeList(items, LIST_LIMIT, (i) =>
          compact({
            type: i.type,
            id: i.id,
            title: i.title,
            scheduledDate: 'scheduledDate' in i ? i.scheduledDate : undefined,
            dueDate: 'dueDate' in i ? i.dueDate : undefined,
            reminderTime: 'reminderTime' in i ? i.reminderTime : undefined,
            repeatRule: 'repeatRule' in i ? i.repeatRule : undefined,
            status: 'status' in i ? i.status : undefined,
          }),
        );
      },
    }),
    defineSharedTool({
      name: 'search',
      label: 'Search tasks and projects',
      description:
        'Full-text search across task titles/notes and project titles/notes. Returns matching non-trashed tasks (active, completed and cancelled) and projects (including completed). Trashed items are not searchable; use list_tasks with view=trash instead.',
      scope: 'read',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({ q: Type.String({ description: 'Search query' }) }),
      execute: async (params) => {
        const [taskResults, projects] = await Promise.all([
          deps.tasks.findAll(userId, { q: params.q, completed: true }),
          deps.projects.findAll(userId),
        ]);
        const needle = params.q.toLowerCase();
        return {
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
        };
      },
    }),
    defineSharedTool({
      name: 'log_completed',
      label: 'Log completed items',
      description:
        'Move all unlogged settled tasks and projects into the Logbook by advancing the account loggedThrough watermark to now.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({}),
      execute: async () => deps.feed.logCompleted(userId),
    }),
    defineSharedTool({
      name: 'empty_trash',
      label: 'Empty trash',
      description:
        'Permanently delete all trashed tasks and projects. This cannot be undone. Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({}),
      execute: async () => deps.feed.emptyTrash(userId),
    }),
  ];
}
