import type { Command } from 'commander';
import type { FeedItem, ReviewQueueResponseDto } from '@taskora/shared';
import { formatTable, printResult, requireHardDeleteConfirmation, shortDate } from '../output';
import { CliError, EXIT_CODES } from '../types';
import { collectValues, createClient } from './context';

const FEED_VIEWS = [
  'inbox',
  'today',
  'tomorrow',
  'upcoming',
  'anytime',
  'someday',
  'deadlines',
  'repeating',
  'logbook',
  'trash',
] as const;

export function registerViewCommands(program: Command): void {
  program
    .command('view <name>')
    .description(`List a bucket or hidden list view (${FEED_VIEWS.join(', ')})`)
    .action(async (name: string, _opts, cmd: Command) => {
      if (!FEED_VIEWS.includes(name as (typeof FEED_VIEWS)[number])) {
        throw new CliError(
          `Unknown view "${name}". Expected one of: ${FEED_VIEWS.join(', ')}`,
          EXIT_CODES.USAGE,
          'INVALID_VIEW',
        );
      }
      const { client, json } = createClient(cmd);
      const items = await client.get<FeedItem[]>('/feed', { view: name });
      printResult(items, json, () =>
        formatTable(
          ['TYPE', 'ID', 'TITLE', 'STATUS', 'SCHEDULED', 'DEADLINE'],
          items.map((item) => [
            item.type,
            item.id,
            item.title,
            item.status,
            shortDate(item.scheduledDate),
            shortDate(item.dueDate),
          ]),
        ),
      );
    });

  program
    .command('search [query]')
    .description('Search tasks by title/notes and optional tag filters')
    .option('--extended', 'Include logbook and broader matches')
    .option('--tag <tagId>', 'Filter by tag id (repeatable)', collectValues, [])
    .action(
      async (
        query: string | undefined,
        opts: { extended?: boolean; tag: string[] },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const result = await client.get<unknown>('/tasks/search', {
          q: query ?? '',
          extended: opts.extended ? true : undefined,
          tagIds: opts.tag.length ? opts.tag.join(',') : undefined,
        });
        printResult(result, json);
      },
    );

  program
    .command('log-completed')
    .description('Move all unlogged completed/cancelled items into Logbook (Log Completed)')
    .action(async (_opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const result = await client.post<{ loggedThrough: string }>('/feed/log-completed');
      printResult(result, json, () => `Logged completed items through ${result.loggedThrough}`);
    });

  const trash = program.command('trash').description('Manage Trash');
  trash
    .command('empty')
    .description('Permanently delete all trashed tasks and projects (requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, 'permanently empty Trash');
      const { client, json } = createClient(cmd);
      const result = await client.post<{ deletedTasks: number; deletedProjects: number }>(
        '/feed/trash/empty',
      );
      printResult(
        result,
        json,
        () =>
          `Emptied Trash: ${result.deletedTasks} tasks and ${result.deletedProjects} projects permanently deleted.`,
      );
    });

  const review = program.command('review').description('Review Projects and Areas');

  review
    .command('list')
    .description('List Projects and Areas currently due for Review')
    .action(async (_opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const queue = await client.get<ReviewQueueResponseDto>('/review/queue');
      printResult(queue, json, () => {
        if (queue.items.length === 0) {
          return queue.upcoming
            ? `Nothing due for review today (${queue.today}). Next review: ${queue.upcoming.date} (${queue.upcoming.count} item(s)).`
            : `Nothing due for review today (${queue.today}).`;
        }
        return formatTable(
          ['KIND', 'ID', 'TITLE', 'NEXT REVIEW', 'LAST REVIEWED'],
          queue.items.map((item) => [
            item.kind,
            item.id,
            item.title,
            shortDate(item.nextReviewDate),
            shortDate(item.lastReviewedOn),
          ]),
        );
      });
    });

  review
    .command('done <kind> <id>')
    .description('Mark a project or area as reviewed today (kind: project | area)')
    .action(async (kind: string, id: string, _opts, cmd: Command) => {
      if (kind !== 'project' && kind !== 'area') {
        throw new CliError('kind must be "project" or "area"', EXIT_CODES.USAGE, 'INVALID_KIND');
      }
      const { client, json } = createClient(cmd);
      const endpoint = kind === 'project' ? `/projects/${id}/review` : `/areas/${id}/review`;
      const result = await client.post<{ id: string; title: string; nextReviewDate?: string }>(
        endpoint,
      );
      printResult(
        result,
        json,
        () => `Marked ${kind} "${result.title}" reviewed. Next review: ${shortDate(result.nextReviewDate)}`,
      );
    });

  review
    .command('postpone <kind> <id> <date>')
    .description('Postpone nextReviewDate (YYYY-MM-DD) for a project or area without marking reviewed')
    .action(async (kind: string, id: string, date: string, _opts, cmd: Command) => {
      if (kind !== 'project' && kind !== 'area') {
        throw new CliError('kind must be "project" or "area"', EXIT_CODES.USAGE, 'INVALID_KIND');
      }
      const { client, json } = createClient(cmd);
      const endpoint = kind === 'project' ? `/projects/${id}` : `/areas/${id}`;
      const result = await client.patch<{ id: string; title: string; nextReviewDate?: string }>(
        endpoint,
        { nextReviewDate: date },
      );
      printResult(
        result,
        json,
        () => `Postponed ${kind} "${result.title}" next review to ${shortDate(result.nextReviewDate)}`,
      );
    });
}
