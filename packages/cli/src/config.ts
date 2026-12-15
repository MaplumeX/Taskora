import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { CliError, EXIT_CODES, type GlobalCliOptions } from './types';

export interface CliProfileConfig {
  url: string;
  token: string;
}

export interface CliConfigFile {
  defaultProfile: string;
  profiles: Record<string, CliProfileConfig>;
}

export interface ResolvedConnection {
  url: string;
  token: string;
  profile: string;
  source: 'flag' | 'env' | 'config';
}

export function normalizeApiUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new CliError(
      `Invalid server URL "${raw}": must start with http:// or https://`,
      EXIT_CODES.USAGE,
      'INVALID_URL',
    );
  }
  return trimmed.endsWith('/api/v1') ? trimmed : `${trimmed}/api/v1`;
}

export function configFilePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TASKORA_CONFIG_PATH) {
    return path.resolve(env.TASKORA_CONFIG_PATH);
  }
  const base = env.XDG_CONFIG_HOME || path.join(homedir(), '.config');
  return path.join(base, 'taskora', 'config.json');
}

export function readConfigFile(env: NodeJS.ProcessEnv = process.env): CliConfigFile {
  const filePath = configFilePath(env);
  if (!existsSync(filePath)) {
    return { defaultProfile: 'default', profiles: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<CliConfigFile>;
    return {
      defaultProfile:
        typeof parsed.defaultProfile === 'string' && parsed.defaultProfile
          ? parsed.defaultProfile
          : 'default',
      profiles:
        parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {},
    };
  } catch (error) {
    throw new CliError(
      `Failed to parse config file ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      EXIT_CODES.ERROR,
      'CONFIG_CORRUPT',
    );
  }
}

export function writeConfigFile(
  config: CliConfigFile,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const filePath = configFilePath(env);
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod (e.g. Windows)
  }
  return filePath;
}

export function saveProfile(
  profileName: string,
  profile: CliProfileConfig,
  makeDefault = true,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const config = readConfigFile(env);
  config.profiles[profileName] = {
    url: normalizeApiUrl(profile.url),
    token: profile.token.trim(),
  };
  if (makeDefault) {
    config.defaultProfile = profileName;
  }
  return writeConfigFile(config, env);
}

export function removeProfile(
  profileName: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const config = readConfigFile(env);
  if (!(profileName in config.profiles)) return false;
  delete config.profiles[profileName];
  if (config.defaultProfile === profileName) {
    config.defaultProfile = Object.keys(config.profiles)[0] ?? 'default';
  }
  writeConfigFile(config, env);
  return true;
}

/**
 * 配置解析优先级：CLI flags > 环境变量（TASKORA_URL / TASKORA_TOKEN）> config.json。
 * See ADR 2026-12-15-mcp-cli-and-agent-skill.
 */
export function resolveConnection(
  opts: GlobalCliOptions,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedConnection {
  const config = readConfigFile(env);
  const profile = opts.profile || env.TASKORA_PROFILE || config.defaultProfile || 'default';
  const stored = config.profiles[profile];

  const rawUrl = opts.url || env.TASKORA_URL || stored?.url;
  const rawToken = opts.token || env.TASKORA_TOKEN || stored?.token;

  if (!rawUrl) {
    throw new CliError(
      'Missing Taskora server URL. Pass --url, set TASKORA_URL, or run "taskora auth login".',
      EXIT_CODES.AUTH,
      'MISSING_URL',
    );
  }
  if (!rawToken) {
    throw new CliError(
      'Missing Taskora access token. Pass --token, set TASKORA_TOKEN, or run "taskora auth login".',
      EXIT_CODES.AUTH,
      'MISSING_TOKEN',
    );
  }

  const source =
    opts.url || opts.token
      ? 'flag'
      : env.TASKORA_URL || env.TASKORA_TOKEN
        ? 'env'
        : 'config';

  return {
    url: normalizeApiUrl(rawUrl),
    token: rawToken.trim(),
    profile,
    source,
  };
}
