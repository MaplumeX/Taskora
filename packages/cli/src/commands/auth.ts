import { hostname } from 'node:os';
import type { Command } from 'commander';
import {
  PAT_SCOPES,
  PAT_TOKEN_PREFIX,
  type CreatePatResponseDto,
  type PatScope,
  type PatSummaryDto,
} from '@taskora/shared';
import {
  configFilePath,
  normalizeApiUrl,
  readConfigFile,
  removeProfile,
  resolveConnection,
  saveProfile,
} from '../config';
import { TaskoraHttpClient } from '../client';
import { formatTable, printResult, shortDate } from '../output';
import { CliError, EXIT_CODES } from '../types';
import { createClient, getGlobalOptions, promptLine } from './context';

interface LoginResponse {
  accessToken: string;
  refreshToken?: string;
  user: { id: string; email: string; displayName?: string | null };
}

async function loginForJwt(
  baseUrl: string,
  emailInput?: string,
  passwordInput?: string,
): Promise<{ accessToken: string; refreshToken?: string; email: string }> {
  const email = emailInput || (await promptLine('Email: '));
  const password = passwordInput || (await promptLine('Password: '));
  if (!email || !password) {
    throw new CliError('Email and password are required', EXIT_CODES.USAGE, 'MISSING_CREDENTIALS');
  }

  const anon = new TaskoraHttpClient(baseUrl, '');
  const res = await anon.post<LoginResponse>(
    '/auth/login',
    { email, password },
    { headers: { 'x-client': 'desktop' }, tokenOverride: null },
  );
  return {
    accessToken: res.accessToken,
    refreshToken: res.refreshToken,
    email: res.user.email,
  };
}

async function cleanupTemporarySession(baseUrl: string, refreshToken?: string): Promise<void> {
  if (!refreshToken) return;
  try {
    const anon = new TaskoraHttpClient(baseUrl, '');
    await anon.post('/auth/logout', { refreshToken }, { tokenOverride: null });
  } catch {
    // Best-effort cleanup of the temporary login session
  }
}

function validateScope(raw: string): PatScope {
  if (!PAT_SCOPES.includes(raw as PatScope)) {
    throw new CliError(
      `Invalid scope "${raw}". Expected one of: ${PAT_SCOPES.join(', ')}`,
      EXIT_CODES.USAGE,
      'INVALID_SCOPE',
    );
  }
  return raw as PatScope;
}

export function registerAuthCommands(program: Command): void {
  const auth = program.command('auth').description('Authenticate with a Taskora server');

  auth
    .command('login')
    .description(
      'Save a Personal Access Token directly (--token) or sign in with email/password to mint a dedicated PAT',
    )
    .option('--email <email>', 'Account email (for interactive/scripted PAT minting)')
    .option('--password <password>', 'Account password')
    .option('--name <name>', 'Name for the minted PAT', `taskora-cli (${hostname()})`)
    .option('--scope <scope>', 'Scope for the minted PAT: read | write | admin', 'write')
    .option('--expires-at <iso>', 'Optional ISO expiration timestamp for the minted PAT')
    .action(
      async (
        opts: {
          email?: string;
          password?: string;
          name: string;
          scope: string;
          expiresAt?: string;
        },
        cmd: Command,
      ) => {
        const globals = getGlobalOptions(cmd);
        const json = Boolean(globals.json);
        const config = readConfigFile();
        const profile = globals.profile || process.env.TASKORA_PROFILE || config.defaultProfile || 'default';
        const rawUrl =
          globals.url ||
          process.env.TASKORA_URL ||
          config.profiles[profile]?.url ||
          (await promptLine('Taskora server URL (e.g. https://taskora.example.com): '));
        const baseUrl = normalizeApiUrl(rawUrl);

        // Path 1: User supplied an existing PAT via --token or TASKORA_TOKEN
        const suppliedToken = globals.token || process.env.TASKORA_TOKEN;
        if (suppliedToken && !opts.email && !opts.password) {
          if (!suppliedToken.startsWith(PAT_TOKEN_PREFIX)) {
            throw new CliError(
              `Token must be a Personal Access Token starting with "${PAT_TOKEN_PREFIX}"`,
              EXIT_CODES.USAGE,
              'INVALID_TOKEN',
            );
          }
          const client = new TaskoraHttpClient(baseUrl, suppliedToken);
          const me = await client.get<{ id: string; email: string }>('/auth/me');
          const filePath = saveProfile(profile, { url: baseUrl, token: suppliedToken }, true);
          printResult(
            { ok: true, profile, url: baseUrl, email: me.email, configPath: filePath },
            json,
            () => `Authenticated as ${me.email} (profile "${profile}" saved to ${filePath})`,
          );
          return;
        }

        // Path 2: Login with email/password, mint a fresh PAT, revoke temporary RT, save PAT
        const scope = validateScope(opts.scope);
        const session = await loginForJwt(baseUrl, opts.email, opts.password);
        try {
          const jwtClient = new TaskoraHttpClient(baseUrl, session.accessToken);
          const created = await jwtClient.post<CreatePatResponseDto>('/auth/tokens', {
            name: opts.name,
            scope,
            ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
          });
          const filePath = saveProfile(profile, { url: baseUrl, token: created.token }, true);
          printResult(
            {
              ok: true,
              profile,
              url: baseUrl,
              email: session.email,
              tokenId: created.id,
              prefix: created.prefix,
              scope: created.scope,
              configPath: filePath,
            },
            json,
            () =>
              `Signed in as ${session.email}. Minted ${created.scope} PAT ${created.prefix}… and saved profile "${profile}" to ${filePath}.`,
          );
        } finally {
          await cleanupTemporarySession(baseUrl, session.refreshToken);
        }
      },
    );

  auth
    .command('status')
    .description('Verify current credentials and display account metadata')
    .action(async (_opts, cmd: Command) => {
      const globals = getGlobalOptions(cmd);
      const conn = resolveConnection(globals);
      const client = new TaskoraHttpClient(conn.url, conn.token);
      const me = await client.get<{
        id: string;
        email: string;
        displayName?: string | null;
        preferences?: { timeZone?: string; loggingMode?: string };
      }>('/auth/me');

      printResult(
        {
          authenticated: true,
          profile: conn.profile,
          source: conn.source,
          url: conn.url,
          tokenPrefix: conn.token.slice(0, 12),
          configPath: configFilePath(),
          user: me,
        },
        Boolean(globals.json),
        () =>
          [
            `Account: ${me.email}${me.displayName ? ` (${me.displayName})` : ''}`,
            `Server:  ${conn.url}`,
            `Profile: ${conn.profile} (source: ${conn.source})`,
            `Zone:    ${me.preferences?.timeZone ?? 'UTC'}`,
          ].join('\n'),
      );
    });

  auth
    .command('logout')
    .description('Remove saved credentials for the active profile')
    .option('--revoke', 'Also revoke the active PAT on the server before removing it locally')
    .action(async (opts: { revoke?: boolean }, cmd: Command) => {
      const globals = getGlobalOptions(cmd);
      const config = readConfigFile();
      const profile = globals.profile || process.env.TASKORA_PROFILE || config.defaultProfile || 'default';
      let revoked = false;
      if (opts.revoke) {
        const { client } = createClient(cmd);
        await client.post('/auth/tokens/revoke-current');
        revoked = true;
      }
      const removed = removeProfile(profile);
      printResult(
        { ok: true, profile, removed, revoked },
        Boolean(globals.json),
        () =>
          `Logged out profile "${profile}"${revoked ? ' and revoked token on server' : ''}.`,
      );
    });

  // Token management requires a login session JWT (PATs cannot manage other PATs).
  const token = program
    .command('token')
    .description('Manage Personal Access Tokens (requires account email/password session)');

  token
    .command('list')
    .description('List active Personal Access Tokens')
    .option('--email <email>', 'Account email')
    .option('--password <password>', 'Account password')
    .action(async (opts: { email?: string; password?: string }, cmd: Command) => {
      const globals = getGlobalOptions(cmd);
      const config = readConfigFile();
      const profile = globals.profile || process.env.TASKORA_PROFILE || config.defaultProfile || 'default';
      const rawUrl = globals.url || process.env.TASKORA_URL || config.profiles[profile]?.url;
      if (!rawUrl) {
        throw new CliError('Missing server URL (--url or TASKORA_URL)', EXIT_CODES.USAGE, 'MISSING_URL');
      }
      const baseUrl = normalizeApiUrl(rawUrl);
      const session = await loginForJwt(baseUrl, opts.email, opts.password);
      try {
        const jwtClient = new TaskoraHttpClient(baseUrl, session.accessToken);
        const list = await jwtClient.get<PatSummaryDto[]>('/auth/tokens');
        printResult(list, Boolean(globals.json), () =>
          formatTable(
            ['ID', 'NAME', 'PREFIX', 'SCOPE', 'LAST USED', 'EXPIRES'],
            list.map((t) => [
              t.id,
              t.name,
              `${t.prefix}…`,
              t.scope,
              shortDate(t.lastUsedAt),
              shortDate(t.expiresAt),
            ]),
          ),
        );
      } finally {
        await cleanupTemporarySession(baseUrl, session.refreshToken);
      }
    });

  token
    .command('create')
    .description('Create a new Personal Access Token')
    .requiredOption('--name <name>', 'Token label')
    .option('--scope <scope>', 'read | write | admin', 'write')
    .option('--expires-at <iso>', 'Optional ISO expiration timestamp')
    .option('--email <email>', 'Account email')
    .option('--password <password>', 'Account password')
    .action(
      async (
        opts: { name: string; scope: string; expiresAt?: string; email?: string; password?: string },
        cmd: Command,
      ) => {
        const globals = getGlobalOptions(cmd);
        const config = readConfigFile();
        const profile = globals.profile || process.env.TASKORA_PROFILE || config.defaultProfile || 'default';
        const rawUrl = globals.url || process.env.TASKORA_URL || config.profiles[profile]?.url;
        if (!rawUrl) {
          throw new CliError('Missing server URL (--url or TASKORA_URL)', EXIT_CODES.USAGE, 'MISSING_URL');
        }
        const baseUrl = normalizeApiUrl(rawUrl);
        const scope = validateScope(opts.scope);
        const session = await loginForJwt(baseUrl, opts.email, opts.password);
        try {
          const jwtClient = new TaskoraHttpClient(baseUrl, session.accessToken);
          const created = await jwtClient.post<CreatePatResponseDto>('/auth/tokens', {
            name: opts.name,
            scope,
            ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
          });
          printResult(created, Boolean(globals.json), () =>
            [
              `Created PAT "${created.name}" (${created.scope})`,
              `ID:    ${created.id}`,
              `Token: ${created.token}`,
              'Save this token now — it will not be displayed again.',
            ].join('\n'),
          );
        } finally {
          await cleanupTemporarySession(baseUrl, session.refreshToken);
        }
      },
    );

  token
    .command('revoke <tokenId>')
    .description('Revoke a Personal Access Token by id')
    .option('--email <email>', 'Account email')
    .option('--password <password>', 'Account password')
    .action(async (tokenId: string, opts: { email?: string; password?: string }, cmd: Command) => {
      const globals = getGlobalOptions(cmd);
      const config = readConfigFile();
      const profile = globals.profile || process.env.TASKORA_PROFILE || config.defaultProfile || 'default';
      const rawUrl = globals.url || process.env.TASKORA_URL || config.profiles[profile]?.url;
      if (!rawUrl) {
        throw new CliError('Missing server URL (--url or TASKORA_URL)', EXIT_CODES.USAGE, 'MISSING_URL');
      }
      const baseUrl = normalizeApiUrl(rawUrl);
      const session = await loginForJwt(baseUrl, opts.email, opts.password);
      try {
        const jwtClient = new TaskoraHttpClient(baseUrl, session.accessToken);
        const res = await jwtClient.delete<{ ok: boolean }>(`/auth/tokens/${tokenId}`);
        printResult({ ...res, id: tokenId }, Boolean(globals.json), () => `Revoked token ${tokenId}`);
      } finally {
        await cleanupTemporarySession(baseUrl, session.refreshToken);
      }
    });
}
