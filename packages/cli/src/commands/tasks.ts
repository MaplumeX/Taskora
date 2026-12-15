import type { Command } from 'commander';
import type { TaskResponseDto } from '@taskora/shared';
import { formatTable, printResult, requireHardDeleteConfirmation, shortDate } from '../output';
import { collectValues, createClient, parseJsonOption } from './context';

export function registerTaskCommands(program: Command): void {
  const task = program.command('task').description('Manage tasks');

  task
    .command('list')
    .description('List tasks with optional view, project, area, tag or query filters')
    .option('--view <view>', 'Filter by bucket/hidden list view')
    .option('--project <id>', 'Filter by project id')
    .option('--area <id>', 'Filter by area id')
    .option('--tag <id>', 'Filter by tag id')
    .option('-q, --query <text>', 'Free-text search in title and notes')
    .option('--completed', 'Include completed and cancelled tasks')
    .action(
      async (
        opts: {
          view?: string;
          project?: string;
          area?: string;
          tag?: string;
          query?: string;
          completed?: boolean;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const items = await client.get<TaskResponseDto[]>('/tasks', {
          view: opts.view,
          projectId: opts.project,
          areaId: opts.area,
          tagId: opts.tag,
          q: opts.query,
          completed: opts.completed ? true : undefined,
        });
        printResult(items, json, () =>
          formatTable(
            ['ID', 'TITLE', 'STATUS', 'START', 'SCHEDULED', 'DEADLINE'],
            items.map((t) => [
              t.id,
              t.title,
              t.status,
              t.start,
              shortDate(t.scheduledDate),
              shortDate(t.dueDate),
            ]),
          ),
        );
      },
    );

  task
    .command('get <id>')
    .description('Get full details of a task (including subtasks, tags and dependencies)')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const item = await client.get<TaskResponseDto>(`/tasks/${id}`);
      printResult(item, json);
    });

  task
    .command('add <title>')
    .description('Create a new task')
    .option('--notes <text>', 'Task notes')
    .option('--start <start>', 'INBOX | ANYTIME | SOMEDAY')
    .option('--scheduled <date>', 'Scheduled date (YYYY-MM-DD)')
    .option('--reminder <time>', 'Reminder time (HH:mm, requires --scheduled)')
    .option('--deadline <date>', 'Deadline date (YYYY-MM-DD)')
    .option('--project <id>', 'Project id')
    .option('--heading <id>', 'Heading id')
    .option('--area <id>', 'Area id')
    .option('--tag <id>', 'Tag id (repeatable)', collectValues, [])
    .option('--blocked-by <id>', 'Predecessor task id (repeatable)', collectValues, [])
    .option('--repeat-json <json>', 'RepeatRule JSON object (requires --scheduled)')
    .action(
      async (
        title: string,
        opts: {
          notes?: string;
          start?: string;
          scheduled?: string;
          reminder?: string;
          deadline?: string;
          project?: string;
          heading?: string;
          area?: string;
          tag: string[];
          blockedBy: string[];
          repeatJson?: string;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = { title };
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.start !== undefined) body.start = opts.start;
        if (opts.scheduled !== undefined) body.scheduledDate = opts.scheduled;
        if (opts.reminder !== undefined) body.reminderTime = opts.reminder;
        if (opts.deadline !== undefined) body.dueDate = opts.deadline;
        if (opts.project !== undefined) body.projectId = opts.project;
        if (opts.heading !== undefined) body.headingId = opts.heading;
        if (opts.area !== undefined) body.areaId = opts.area;
        if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.blockedBy.length > 0) body.blockedByIds = opts.blockedBy;
        if (opts.repeatJson !== undefined) {
          body.repeatRule = parseJsonOption(opts.repeatJson, '--repeat-json');
        }
        const created = await client.post<TaskResponseDto>('/tasks', body);
        printResult(created, json, () => `Created task ${created.id}: ${created.title}`);
      },
    );

  task
    .command('update <id>')
    .description('Update fields of an existing task')
    .option('--title <title>', 'New title')
    .option('--notes <text>', 'New notes')
    .option('--start <start>', 'INBOX | ANYTIME | SOMEDAY')
    .option('--scheduled <date>', 'Scheduled date (YYYY-MM-DD) or "null" to clear')
    .option('--reminder <time>', 'Reminder time (HH:mm) or "null" to clear')
    .option('--deadline <date>', 'Deadline (YYYY-MM-DD) or "null" to clear')
    .option('--project <id>', 'Project id or "null" to clear')
    .option('--area <id>', 'Area id or "null" to clear')
    .option('--tag <id>', 'Replace tag ids (repeatable; use --clear-tags to clear)', collectValues, [])
    .option('--clear-tags', 'Remove all tags')
    .option('--blocked-by <id>', 'Replace predecessor task ids (repeatable)', collectValues, [])
    .option('--clear-blocked-by', 'Clear all predecessor dependencies')
    .option('--repeat-json <json>', 'RepeatRule JSON or "null" to clear')
    .action(
      async (
        id: string,
        opts: {
          title?: string;
          notes?: string;
          start?: string;
          scheduled?: string;
          reminder?: string;
          deadline?: string;
          project?: string;
          area?: string;
          tag: string[];
          clearTags?: boolean;
          blockedBy: string[];
          clearBlockedBy?: boolean;
          repeatJson?: string;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const nullable = (v?: string) => (v === 'null' ? null : v);
        const body: Record<string, unknown> = {};
        if (opts.title !== undefined) body.title = opts.title;
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.start !== undefined) body.start = opts.start;
        if (opts.scheduled !== undefined) body.scheduledDate = nullable(opts.scheduled);
        if (opts.reminder !== undefined) body.reminderTime = nullable(opts.reminder);
        if (opts.deadline !== undefined) body.dueDate = nullable(opts.deadline);
        if (opts.project !== undefined) body.projectId = nullable(opts.project);
        if (opts.area !== undefined) body.areaId = nullable(opts.area);
        if (opts.clearTags) body.tagIds = [];
        else if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.clearBlockedBy) body.blockedByIds = [];
        else if (opts.blockedBy.length > 0) body.blockedByIds = opts.blockedBy;
        if (opts.repeatJson !== undefined) {
          body.repeatRule =
            opts.repeatJson === 'null' ? null : parseJsonOption(opts.repeatJson, '--repeat-json');
        }
        const updated = await client.patch<TaskResponseDto>(`/tasks/${id}`, body);
        printResult(updated, json, () => `Updated task ${updated.id}: ${updated.title}`);
      },
    );

  const simpleTaskPost = (sub: string, desc: string, endpointSuffix: string, label: string) => {
    task
      .command(`${sub} <id>`)
      .description(desc)
      .action(async (id: string, _opts, cmd: Command) => {
        const { client, json } = createClient(cmd);
        const res = await client.post<Record<string, unknown>>(`/tasks/${id}/${endpointSuffix}`);
        printResult(res, json, () => `${label} task ${id}`);
      });
  };

  simpleTaskPost('done', 'Complete a task', 'complete', 'Completed');
  simpleTaskPost('reopen', 'Reopen a completed task', 'uncomplete', 'Reopened');
  simpleTaskPost('cancel', 'Cancel a task (reversible)', 'cancel', 'Cancelled');
  simpleTaskPost('uncancel', 'Uncancel a cancelled task', 'uncancel', 'Uncancelled');
  simpleTaskPost('restore', 'Put Back a trashed task', 'restore', 'Restored');
  simpleTaskPost('skip', 'Skip current occurrence of a repeating task', 'skip', 'Skipped');
  simpleTaskPost('next-copy', 'Create next repeat instance ahead of time', 'next-copy', 'Created next copy for');
  simpleTaskPost('duplicate', 'Duplicate a task', 'duplicate', 'Duplicated');
  simpleTaskPost('convert', 'Convert a task into a new Project', 'convert-to-project', 'Converted');

  task
    .command('delete <id>')
    .description('Soft-delete a task to Trash (restorable via task restore)')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/tasks/${id}`);
      printResult(res, json, () => `Moved task ${id} to Trash`);
    });

  task
    .command('reorder <ids...>')
    .description('Set manual sort order of tasks')
    .action(async (ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post('/tasks/reorder', { orderedIds: ids });
      printResult({ ok: true, reordered: ids.length }, json, () => `Reordered ${ids.length} tasks`);
    });

  // ── Subtasks ─────────────────────────────────────────────────────────────
  const subtask = program.command('subtask').description('Manage subtasks');

  subtask
    .command('add <taskId> <title>')
    .description('Add a subtask to a task')
    .action(async (taskId: string, title: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const created = await client.post<{ id: string; title: string }>(
        `/tasks/${taskId}/subtasks`,
        { title },
      );
      printResult(created, json, () => `Created subtask ${created.id}: ${created.title}`);
    });

  const simpleSubtaskPost = (sub: string, desc: string, suffix: string, label: string) => {
    subtask
      .command(`${sub} <id>`)
      .description(desc)
      .action(async (id: string, _opts, cmd: Command) => {
        const { client, json } = createClient(cmd);
        const res = await client.post(`/subtasks/${id}/${suffix}`);
        printResult(res, json, () => `${label} subtask ${id}`);
      });
  };

  simpleSubtaskPost('done', 'Complete a subtask', 'complete', 'Completed');
  simpleSubtaskPost('reopen', 'Reopen a subtask', 'uncomplete', 'Reopened');
  simpleSubtaskPost('cancel', 'Cancel a subtask', 'cancel', 'Cancelled');
  simpleSubtaskPost('uncancel', 'Uncancel a subtask', 'uncancel', 'Uncancelled');

  subtask
    .command('delete <id>')
    .description('Permanently delete a subtask (requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (id: string, opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, `permanently delete subtask ${id}`);
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/subtasks/${id}`);
      printResult(res ?? { ok: true, id }, json, () => `Permanently deleted subtask ${id}`);
    });

  subtask
    .command('reorder <taskId> <ids...>')
    .description('Reorder subtasks within a task')
    .action(async (taskId: string, ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post(`/tasks/${taskId}/subtasks/reorder`, { orderedIds: ids });
      printResult(
        { ok: true, taskId, reordered: ids.length },
        json,
        () => `Reordered ${ids.length} subtasks`,
      );
    });
}
