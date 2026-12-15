import { CliError, EXIT_CODES } from './types';

export function printResult(
  data: unknown,
  jsonMode: boolean,
  humanFormatter?: (data: unknown) => string,
): void {
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  if (humanFormatter) {
    process.stdout.write(`${humanFormatter(data)}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function printError(error: unknown, jsonMode: boolean): number {
  const cliErr =
    error instanceof CliError
      ? error
      : new CliError(
          error instanceof Error ? error.message : String(error),
          EXIT_CODES.ERROR,
          'ERROR',
        );

  if (jsonMode) {
    process.stderr.write(
      `${JSON.stringify(
        {
          error: {
            code: cliErr.code,
            message: cliErr.message,
            ...(cliErr.status !== undefined ? { status: cliErr.status } : {}),
          },
        },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stderr.write(`Error [${cliErr.code}]: ${cliErr.message}\n`);
  }
  return cliErr.exitCode;
}

/**
 * 不可逆硬删除命令的 CLI 防呆门禁：必须显式传 --yes 或 --force。
 * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
 */
export function requireHardDeleteConfirmation(
  confirmed: boolean | undefined,
  actionDescription: string,
): void {
  if (!confirmed) {
    throw new CliError(
      `Refusing to ${actionDescription} without --yes (or --force). This operation is permanent and requires an admin-scoped PAT.`,
      EXIT_CODES.USAGE,
      'CONFIRMATION_REQUIRED',
    );
  }
}

export function formatTable(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return '(empty)';
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
  );
  const line = (cols: string[]) =>
    cols.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(headers), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

export function shortDate(value: unknown): string {
  if (typeof value !== 'string' || !value) return '-';
  return value.slice(0, 10);
}
