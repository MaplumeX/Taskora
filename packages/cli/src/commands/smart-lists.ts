import type { Command } from 'commander';
import {
  normalizeSmartListRules,
  type SmartListResponseDto,
  type TaskResponseDto,
} from '@taskora/shared';

import { formatTable, printResult, requireHardDeleteConfirmation, shortDate } from '../output';
import { CliError, EXIT_CODES } from '../types';
import { createClient, parseJsonOption } from './context';

export function registerSmartListCommands(program: Command): void {
  const sl = program
    .command('smart-list')
    .description('Manage Smart Lists (custom rule-based dynamic task views)');

  sl.command('list')
    .description('List all Smart Lists')
    .action(async (_opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const list = await client.get<SmartListResponseDto[]>('/smart-lists');
      printResult(list, json, () =>
        formatTable(
          ['ID', 'TITLE', 'ICON', 'COLOR', 'COUNT'],
          list.map((item) => [
            item.id,
            item.title,
            item.icon,
            item.color,
            item.showCount ? 'yes' : 'no',
          ]),
        ),
      );
    });

  sl.command('show <id>')
    .description('Show one Smart List by id')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const item = await client.get<SmartListResponseDto>(`/smart-lists/${id}`);
      printResult(item, json);
    });

  sl.command('tasks <id>')
    .description('Evaluate a Smart List and list matching active tasks')
    .action(async (id: string, _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      const tasks = await client.get<TaskResponseDto[]>(`/smart-lists/${id}/tasks`);
      printResult(tasks, json, () =>
        formatTable(
          ['ID', 'TITLE', 'START', 'SCHEDULED', 'DEADLINE'],
          tasks.map((t) => [
            t.id,
            t.title,
            t.start,
            shortDate(t.scheduledDate),
            shortDate(t.dueDate),
          ]),
        ),
      );
    });

  sl.command('create <title>')
    .description('Create a new Smart List')
    .option('--icon <icon>', 'Icon name (e.g. sparkles, clock, flame, flag)')
    .option('--color <color>', 'Icon color (blue|indigo|violet|pink|amber|emerald|teal|slate)')
    .option('--rules-json <json>', 'Nested SmartListRuleGroup JSON')
    .option('--no-show-count', 'Hide count in sidebar')
    .action(
      async (
        title: string,
        opts: {
          icon?: string;
          color?: string;
          rulesJson?: string;
          showCount?: boolean;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = { title };
        if (opts.icon !== undefined) body.icon = opts.icon;
        if (opts.color !== undefined) body.color = opts.color;
        if (opts.rulesJson !== undefined) {
          const parsed = parseJsonOption<unknown>(opts.rulesJson, '--rules-json');
          const normalized = normalizeSmartListRules(parsed);
          if (!normalized) {
            throw new CliError('Invalid Smart List rules tree', EXIT_CODES.USAGE, 'INVALID_RULES');
          }
          body.rules = normalized;
        }
        if (opts.showCount === false) body.showCount = false;
        const created = await client.post<SmartListResponseDto>('/smart-lists', body);
        printResult(created, json, () => `Created smart list ${created.id}: ${created.title}`);
      },
    );

  sl.command('update <id>')
    .description('Update a Smart List')
    .option('--title <title>', 'New title')
    .option('--icon <icon>', 'Icon name')
    .option('--color <color>', 'Icon color')
    .option('--rules-json <json>', 'Nested SmartListRuleGroup JSON')
    .option('--show-count', 'Show count in sidebar')
    .option('--no-show-count', 'Hide count in sidebar')
    .action(
      async (
        id: string,
        opts: {
          title?: string;
          icon?: string;
          color?: string;
          rulesJson?: string;
          showCount?: boolean;
        },
        cmd: Command,
      ) => {
        const { client, json } = createClient(cmd);
        const body: Record<string, unknown> = {};
        if (opts.title !== undefined) body.title = opts.title;
        if (opts.icon !== undefined) body.icon = opts.icon;
        if (opts.color !== undefined) body.color = opts.color;
        if (opts.rulesJson !== undefined) {
          const parsed = parseJsonOption<unknown>(opts.rulesJson, '--rules-json');
          const normalized = normalizeSmartListRules(parsed);
          if (!normalized) {
            throw new CliError('Invalid Smart List rules tree', EXIT_CODES.USAGE, 'INVALID_RULES');
          }
          body.rules = normalized;
        }
        if (typeof opts.showCount === 'boolean') body.showCount = opts.showCount;
        const updated = await client.patch<SmartListResponseDto>(`/smart-lists/${id}`, body);
        printResult(updated, json, () => `Updated smart list ${updated.id}: ${updated.title}`);
      },
    );

  sl.command('reorder <ids...>')
    .description('Reorder Smart Lists in sidebar order')
    .action(async (ids: string[], _opts, cmd: Command) => {
      const { client, json } = createClient(cmd);
      await client.post('/smart-lists/reorder', { orderedIds: ids });
      printResult({ reordered: ids.length }, json, () => `Reordered ${ids.length} smart lists`);
    });

  sl.command('delete <id>')
    .description('Permanently delete a Smart List (does not delete any tasks; requires --yes and admin PAT)')
    .option('--yes', 'Confirm permanent deletion')
    .option('--force', 'Alias for --yes')
    .action(async (id: string, opts: { yes?: boolean; force?: boolean }, cmd: Command) => {
      requireHardDeleteConfirmation(opts.yes || opts.force, `delete smart list ${id}`);
      const { client, json } = createClient(cmd);
      await client.delete(`/smart-lists/${id}`);
      printResult({ id, deleted: true }, json, () => `Deleted smart list ${id}`);
    });
}
