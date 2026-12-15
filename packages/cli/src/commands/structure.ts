import type { Command } from 'commander';
import type {
  AreaResponseDto,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  TagResponseDto,
} from '@taskora/shared';
import { formatTable, printResult, requireHardDeleteConfirmation, shortDate } from '../output';
import { collectValues, createClient, parseJsonOption } from './context';

export function registerStructureCommands(program: Command): void {
  // ── Projects ─────────────────────────────────────────────────────────────
  const project = program.command('project').description('Manage projects');

  project
    .command('list')
    .description('List projects (optionally --view active|all|logged)')
    .option('--view <view>', 'active | all | logged')
    .action(async (opts: { view?: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const list = await client.get<ProjectResponseDto[]>('/projects', { view: opts.view });
      printResult(list, json, () =>
        formatTable(
          ['ID', 'TITLE', 'STATUS', 'START', 'SCHEDULED', 'DEADLINE', 'PROGRESS'],
          list.map((p) => [
            p.id,
            p.title,
            p.status,
            p.start,
            shortDate(p.scheduledDate),
            shortDate(p.dueDate),
            `${p.taskCompletedCount}/${p.taskTotalCount}`,
          ]),
        ),
      );
    });

  project
    .command('get <id>')
    .description('Get one project by id')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const item = await client.get<ProjectResponseDto>(`/projects/${id}`);
      printResult(item, json);
    });

  project
    .command('add <title>')
    .description('Create a new project')
    .option('--notes <text>', 'Project notes')
    .option('--area <id>', 'Area id')
    .option('--heading <id>', 'Area heading id')
    .option('--start <start>', 'ANYTIME | SOMEDAY')
    .option('--scheduled <date>', 'Scheduled date (YYYY-MM-DD)')
    .option('--deadline <date>', 'Deadline (YYYY-MM-DD)')
    .option('--tag <id>', 'Tag id (repeatable)', collectValues, [])
    .option('--next-review <date>', 'Next review date (YYYY-MM-DD)')
    .action(
      async (
        title: string,
        opts: {
          notes?: string;
          area?: string;
          heading?: string;
          start?: string;
          scheduled?: string;
          deadline?: string;
          tag: string[];
          nextReview?: string;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = { title };
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.area !== undefined) body.areaId = opts.area;
        if (opts.heading !== undefined) body.headingId = opts.heading;
        if (opts.start !== undefined) body.start = opts.start;
        if (opts.scheduled !== undefined) body.scheduledDate = opts.scheduled;
        if (opts.deadline !== undefined) body.dueDate = opts.deadline;
        if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.nextReview !== undefined) body.nextReviewDate = opts.nextReview;
        const created = await client.post<ProjectResponseDto>('/projects', body);
        printResult(created, json, () => `Created project ${created.id}: ${created.title}`);
      },
    );

  project
    .command('update <id>')
    .description('Update a project')
    .option('--title <title>', 'New title')
    .option('--notes <text>', 'New notes')
    .option('--area <id>', 'Area id or "null" to clear')
    .option('--heading <id>', 'Area heading id or "null" to clear')
    .option('--start <start>', 'ANYTIME | SOMEDAY')
    .option('--scheduled <date>', 'Scheduled date (YYYY-MM-DD) or "null" to clear')
    .option('--deadline <date>', 'Deadline (YYYY-MM-DD) or "null" to clear')
    .option('--tag <id>', 'Replace tag ids (repeatable)', collectValues, [])
    .option('--clear-tags', 'Remove all tags')
    .option('--repeat-json <json>', 'RepeatRule JSON or "null" to clear')
    .option('--next-review <date>', 'Next review date (YYYY-MM-DD)')
    .action(
      async (
        id: string,
        opts: {
          title?: string;
          notes?: string;
          area?: string;
          heading?: string;
          start?: string;
          scheduled?: string;
          deadline?: string;
          tag: string[];
          clearTags?: boolean;
          repeatJson?: string;
          nextReview?: string;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const nullable = (v?: string) => (v === 'null' ? null : v);
        const body: Record<string, unknown> = {};
        if (opts.title !== undefined) body.title = opts.title;
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.area !== undefined) body.areaId = nullable(opts.area);
        if (opts.heading !== undefined) body.headingId = nullable(opts.heading);
        if (opts.start !== undefined) body.start = opts.start;
        if (opts.scheduled !== undefined) body.scheduledDate = nullable(opts.scheduled);
        if (opts.deadline !== undefined) body.dueDate = nullable(opts.deadline);
        if (opts.clearTags) body.tagIds = [];
        else if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.repeatJson !== undefined) {
          body.repeatRule =
            opts.repeatJson === 'null' ? null : parseJsonOption(opts.repeatJson, '--repeat-json');
        }
        if (opts.nextReview !== undefined) body.nextReviewDate = opts.nextReview;
        const updated = await client.patch<ProjectResponseDto>(`/projects/${id}`, body);
        printResult(updated, json, () => `Updated project ${updated.id}: ${updated.title}`);
      },
    );

  project
    .command('done <id>')
    .description('Complete a project')
    .option('--settle <mode>', 'How to settle remaining active tasks: completed | cancelled')
    .action(async (id: string, opts: { settle?: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post<ProjectResponseDto>(
        `/projects/${id}/complete`,
        opts.settle ? { settleRemaining: opts.settle } : {},
      );
      printResult(res, json, () => `Completed project ${id}`);
    });

  const simpleProjectPost = (sub: string, desc: string, suffix: string, label: string) => {
    project
      .command(`${sub} <id>`)
      .description(desc)
      .action(async (id: string, _opts, cmd: Command) => {
        const { client, json } = createClient(cmd);
        const res = await client.post(`/projects/${id}/${suffix}`);
        printResult(res, json, () => `${label} project ${id}`);
      });
  };

  simpleProjectPost('reopen', 'Reopen a completed project', 'uncomplete', 'Reopened');
  simpleProjectPost('restore', 'Put Back a trashed project', 'restore', 'Restored');
  simpleProjectPost('skip', 'Skip current occurrence of a repeating project', 'skip', 'Skipped');
  simpleProjectPost('next-copy', 'Create next repeat project instance ahead of time', 'next-copy', 'Created next copy for');
  simpleProjectPost('duplicate', 'Duplicate a project', 'duplicate', 'Duplicated');
  simpleProjectPost('review', 'Mark a project as reviewed today', 'review', 'Marked reviewed');

  project
    .command('delete <id>')
    .description('Soft-delete a project to Trash (restorable via project restore)')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/projects/${id}`);
      printResult(res, json, () => `Moved project ${id} to Trash`);
    });

  project
    .command('reorder <ids...>')
    .description('Reorder projects')
    .action(async (ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post('/projects/reorder', { orderedIds: ids });
      printResult({ ok: true, reordered: ids.length }, json, () => `Reordered ${ids.length} projects`);
    });

  // ── Areas ────────────────────────────────────────────────────────────────
  const area = program.command('area').description('Manage areas');

  area
    .command('list')
    .description('List all areas')
    .action(async (_opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const list = await client.get<AreaResponseDto[]>('/areas');
      printResult(list, json, () =>
        formatTable(
          ['ID', 'TITLE', 'NEXT REVIEW'],
          list.map((a) => [a.id, a.title, shortDate(a.nextReviewDate)]),
        ),
      );
    });

  area
    .command('get <id>')
    .description('Get one area by id')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const item = await client.get<AreaResponseDto>(`/areas/${id}`);
      printResult(item, json);
    });

  area
    .command('add <title>')
    .description('Create an area')
    .option('--notes <text>', 'Area notes')
    .option('--tag <id>', 'Tag id (repeatable)', collectValues, [])
    .option('--next-review <date>', 'Next review date (YYYY-MM-DD)')
    .action(
      async (
        title: string,
        opts: { notes?: string; tag: string[]; nextReview?: string },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = { title };
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.nextReview !== undefined) body.nextReviewDate = opts.nextReview;
        const created = await client.post<AreaResponseDto>('/areas', body);
        printResult(created, json, () => `Created area ${created.id}: ${created.title}`);
      },
    );

  area
    .command('update <id>')
    .description('Update an area')
    .option('--title <title>', 'New title')
    .option('--notes <text>', 'New notes')
    .option('--tag <id>', 'Replace tag ids (repeatable)', collectValues, [])
    .option('--clear-tags', 'Remove all tags')
    .option('--next-review <date>', 'Next review date (YYYY-MM-DD)')
    .action(
      async (
        id: string,
        opts: {
          title?: string;
          notes?: string;
          tag: string[];
          clearTags?: boolean;
          nextReview?: string;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = {};
        if (opts.title !== undefined) body.title = opts.title;
        if (opts.notes !== undefined) body.notes = opts.notes;
        if (opts.clearTags) body.tagIds = [];
        else if (opts.tag.length > 0) body.tagIds = opts.tag;
        if (opts.nextReview !== undefined) body.nextReviewDate = opts.nextReview;
        const updated = await client.patch<AreaResponseDto>(`/areas/${id}`, body);
        printResult(updated, json, () => `Updated area ${updated.id}: ${updated.title}`);
      },
    );

  area
    .command('review <id>')
    .description('Mark an area as reviewed today')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post<AreaResponseDto>(`/areas/${id}/review`);
      printResult(res, json, () => `Marked area ${id} reviewed`);
    });

  area
    .command('delete <id>')
    .description('Permanently delete an area (its projects and tasks move to Trash; requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (id: string, opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, `permanently delete area ${id}`);
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/areas/${id}`);
      printResult(res ?? { ok: true, id }, json, () => `Permanently deleted area ${id}`);
    });

  area
    .command('reorder <ids...>')
    .description('Reorder areas')
    .action(async (ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post('/areas/reorder', { orderedIds: ids });
      printResult({ ok: true, reordered: ids.length }, json, () => `Reordered ${ids.length} areas`);
    });

  // ── Headings ─────────────────────────────────────────────────────────────
  const heading = program.command('heading').description('Manage Project / Area headings');

  heading
    .command('list')
    .description('List headings for a project or area, or all active headings')
    .option('--project <id>', 'Project id')
    .option('--area <id>', 'Area id')
    .option('--include-archived', 'Include archived headings')
    .action(
      async (
        opts: { project?: string; area?: string; includeArchived?: boolean },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const list =
          opts.project || opts.area
            ? await client.get<ProjectHeadingResponseDto[]>('/project-headings', {
                projectId: opts.project,
                areaId: opts.area,
                includeArchived: opts.includeArchived ? true : undefined,
              })
            : await client.get<ProjectHeadingResponseDto[]>('/project-headings/active');
        printResult(list, json, () =>
          formatTable(
            ['ID', 'TITLE', 'STATUS', 'PROJECT', 'AREA'],
            list.map((h) => [h.id, h.title, h.status, h.projectId ?? '-', h.areaId ?? '-']),
          ),
        );
      },
    );

  heading
    .command('add <title>')
    .description('Create a heading inside a project or area')
    .option('--project <id>', 'Target project id')
    .option('--area <id>', 'Target area id')
    .action(async (title: string, opts: { project?: string; area?: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const created = await client.post<ProjectHeadingResponseDto>('/project-headings', {
        title,
        projectId: opts.project,
        areaId: opts.area,
      });
      printResult(created, json, () => `Created heading ${created.id}: ${created.title}`);
    });

  heading
    .command('update <id> <title>')
    .description('Rename a heading')
    .action(async (id: string, title: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const updated = await client.patch<ProjectHeadingResponseDto>(`/project-headings/${id}`, {
        title,
      });
      printResult(updated, json, () => `Updated heading ${id}: ${title}`);
    });

  heading
    .command('move <id>')
    .description('Move a heading and its items to another project or area')
    .option('--project <id>', 'Target project id')
    .option('--area <id>', 'Target area id')
    .action(async (id: string, opts: { project?: string; area?: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post(`/project-headings/${id}/move`, {
        projectId: opts.project,
        areaId: opts.area,
      });
      printResult(res, json, () => `Moved heading ${id}`);
    });

  heading
    .command('archive <id>')
    .description('Archive a heading and complete its active items')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post(`/project-headings/${id}/archive`);
      printResult(res, json, () => `Archived heading ${id}`);
    });

  heading
    .command('unarchive <id>')
    .description('Unarchive a heading')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post(`/project-headings/${id}/unarchive`);
      printResult(res, json, () => `Unarchived heading ${id}`);
    });

  heading
    .command('convert <id>')
    .description('Convert a heading into a new Project')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const res = await client.post<ProjectResponseDto>(
        `/project-headings/${id}/convert-to-project`,
      );
      printResult(res, json, () => `Converted heading ${id} into project ${res.id}`);
    });

  heading
    .command('delete <id>')
    .description('Permanently delete a heading (its items move to Trash; requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (id: string, opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, `permanently delete heading ${id}`);
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/project-headings/${id}`);
      printResult(res ?? { ok: true, id }, json, () => `Permanently deleted heading ${id}`);
    });

  heading
    .command('reorder')
    .description('Reorder headings and items layout using a JSON payload (--layout-json)')
    .requiredOption('--layout-json <json>', 'ReorderProjectHeadingLayoutDto JSON payload')
    .action(async (opts: { layoutJson: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const payload = parseJsonOption<Record<string, unknown>>(opts.layoutJson, '--layout-json');
      const res = await client.post('/project-headings/reorder', payload);
      printResult(res ?? { ok: true }, json, () => 'Reordered heading layout');
    });

  // ── Tags ─────────────────────────────────────────────────────────────────
  const tag = program.command('tag').description('Manage tags');

  tag
    .command('list')
    .description('List all tags')
    .action(async (_opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const list = await client.get<TagResponseDto[]>('/tags');
      printResult(list, json, () =>
        formatTable(
          ['ID', 'TITLE', 'COLOR', 'PARENT'],
          list.map((t) => [t.id, t.title, t.color, t.parentId ?? '-']),
        ),
      );
    });

  tag
    .command('add <title>')
    .description('Create a tag')
    .option('--color <hex>', 'Hex color (e.g. #3B82F6)')
    .option('--parent <id>', 'Parent tag id')
    .action(async (title: string, opts: { color?: string; parent?: string }, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const created = await client.post<TagResponseDto>('/tags', {
        title,
        color: opts.color,
        parentId: opts.parent,
      });
      printResult(created, json, () => `Created tag ${created.id}: ${created.title}`);
    });

  tag
    .command('update <id>')
    .description('Update a tag')
    .option('--title <title>', 'New title')
    .option('--color <hex>', 'New hex color')
    .option('--parent <id>', 'Parent tag id or "null" to promote to top-level')
    .action(
      async (id: string, opts: { title?: string; color?: string; parent?: string }, cmd: Command) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = {};
        if (opts.title !== undefined) body.title = opts.title;
        if (opts.color !== undefined) body.color = opts.color;
        if (opts.parent !== undefined) body.parentId = opts.parent === 'null' ? null : opts.parent;
        const updated = await client.patch<TagResponseDto>(`/tags/${id}`, body);
        printResult(updated, json, () => `Updated tag ${updated.id}: ${updated.title}`);
      },
    );

  tag
    .command('delete <id>')
    .description('Permanently delete a tag (requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (id: string, opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, `permanently delete tag ${id}`);
      const { client, json } = createClient(cmd);
      const res = await client.delete(`/tags/${id}`);
      printResult(res ?? { ok: true, id }, json, () => `Permanently deleted tag ${id}`);
    });

  tag
    .command('reorder <ids...>')
    .description('Reorder tags')
    .action(async (ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post('/tags/reorder', { orderedIds: ids });
      printResult({ ok: true, reordered: ids.length }, json, () => `Reordered ${ids.length} tags`);
    });
}
