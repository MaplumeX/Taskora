declare global {
  const __TASKORA_CLI_VERSION__: string | undefined;
}

export const CLI_VERSION =
  typeof __TASKORA_CLI_VERSION__ === 'string' ? __TASKORA_CLI_VERSION__ : '0.0.0-dev';

export const EXIT_CODES = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  AUTH: 3,
  FORBIDDEN: 4,
  NOT_FOUND: 5,
} as const;

export interface GlobalCliOptions {
  url?: string;
  token?: string;
  profile?: string;
  json?: boolean;
}

export class CliError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number = EXIT_CODES.ERROR,
    public readonly code: string = 'ERROR',
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'CliError';
  }
}
