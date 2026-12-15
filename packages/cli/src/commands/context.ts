import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { Command } from 'commander';
import { resolveConnection } from '../config';
import { TaskoraHttpClient } from '../client';
import { CliError, EXIT_CODES, type GlobalCliOptions } from '../types';

export function getGlobalOptions(cmd: Command): GlobalCliOptions {
  return cmd.optsWithGlobals<GlobalCliOptions>();
}

export function createClient(cmd: Command): {
  client: TaskoraHttpClient;
  json: boolean;
  profile: string;
  url: string;
} {
  const opts = getGlobalOptions(cmd);
  const conn = resolveConnection(opts);
  return {
    client: new TaskoraHttpClient(conn.url, conn.token),
    json: Boolean(opts.json),
    profile: conn.profile,
    url: conn.url,
  };
}

export function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function parseJsonOption<T>(raw: string, optionName: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new CliError(
      `Invalid JSON for ${optionName}: ${error instanceof Error ? error.message : String(error)}`,
      EXIT_CODES.USAGE,
      'INVALID_JSON',
    );
  }
}

export async function promptLine(question: string): Promise<string> {
  if (!input.isTTY) {
    throw new CliError(
      `Interactive input required for "${question}" but stdin is not a TTY. Pass the corresponding CLI flag instead.`,
      EXIT_CODES.USAGE,
      'NON_INTERACTIVE',
    );
  }
  const rl = createInterface({ input, output });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}
