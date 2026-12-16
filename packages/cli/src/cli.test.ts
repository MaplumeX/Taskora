import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeApiUrl,
  readConfigFile,
  removeProfile,
  resolveConnection,
  saveProfile,
} from './config';
import { TaskoraHttpClient } from './client';
import { requireHardDeleteConfirmation } from './output';
import { buildProgram } from './program';
import { CliError, EXIT_CODES } from './types';

describe('@maplume/taskora-cli config & connection resolution', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeEnv() {
    const dir = mkdtempSync(path.join(tmpdir(), 'taskora-cli-test-'));
    tempDirs.push(dir);
    return { TASKORA_CONFIG_PATH: path.join(dir, 'config.json') };
  }

  it('normalizes URLs with or without /api/v1', () => {
    expect(normalizeApiUrl('https://taskora.example.com')).toBe('https://taskora.example.com/api/v1');
    expect(normalizeApiUrl('https://taskora.example.com/')).toBe('https://taskora.example.com/api/v1');
    expect(normalizeApiUrl('http://localhost:3000/api/v1/')).toBe('http://localhost:3000/api/v1');
    expect(() => normalizeApiUrl('taskora.example.com')).toThrow(CliError);
  });

  it('writes config with 0600 permissions and enforces precedence: flags > env > config', () => {
    const env = makeEnv();
    const savedPath = saveProfile(
      'work',
      { url: 'https://cfg.example.com', token: 'tsk_cfg' },
      true,
      env,
    );

    if (process.platform !== 'win32') {
      const mode = statSync(savedPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    const fromConfig = resolveConnection({}, env);
    expect(fromConfig).toEqual({
      url: 'https://cfg.example.com/api/v1',
      token: 'tsk_cfg',
      profile: 'work',
      source: 'config',
    });

    const fromEnv = resolveConnection(
      {},
      { ...env, TASKORA_URL: 'https://env.example.com', TASKORA_TOKEN: 'tsk_env' },
    );
    expect(fromEnv.url).toBe('https://env.example.com/api/v1');
    expect(fromEnv.token).toBe('tsk_env');
    expect(fromEnv.source).toBe('env');

    const fromFlag = resolveConnection(
      { url: 'https://flag.example.com', token: 'tsk_flag' },
      { ...env, TASKORA_URL: 'https://env.example.com', TASKORA_TOKEN: 'tsk_env' },
    );
    expect(fromFlag.url).toBe('https://flag.example.com/api/v1');
    expect(fromFlag.token).toBe('tsk_flag');
    expect(fromFlag.source).toBe('flag');

    expect(removeProfile('work', env)).toBe(true);
    expect(readConfigFile(env).profiles).toEqual({});
  });
});

describe('@maplume/taskora-cli HTTP client & safety rails', () => {
  it('maps HTTP status codes to stable CLI exit codes', async () => {
    const fakeFetch = vi.fn(async (url: string) => {
      if (url.includes('/401')) {
        return new Response(JSON.stringify({ message: 'Invalid token' }), { status: 401 });
      }
      if (url.includes('/403')) {
        return new Response(JSON.stringify({ message: 'Insufficient scope' }), { status: 403 });
      }
      if (url.includes('/404')) {
        return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = new TaskoraHttpClient('https://taskora.test/api/v1', 'tsk_test', fakeFetch as never);

    await expect(client.get('/ok')).resolves.toEqual({ ok: true });
    await expect(client.get('/401')).rejects.toMatchObject({ exitCode: EXIT_CODES.AUTH, status: 401 });
    await expect(client.get('/403')).rejects.toMatchObject({ exitCode: EXIT_CODES.FORBIDDEN, status: 403 });
    await expect(client.get('/404')).rejects.toMatchObject({ exitCode: EXIT_CODES.NOT_FOUND, status: 404 });
  });

  it('requires --yes or --force for permanent hard-delete commands', () => {
    expect(() => requireHardDeleteConfirmation(false, 'empty Trash')).toThrow(CliError);
    expect(() => requireHardDeleteConfirmation(undefined, 'delete area')).toThrow(CliError);
    expect(() => requireHardDeleteConfirmation(true, 'empty Trash')).not.toThrow();
  });

  it('registers all top-level command groups', () => {
    const program = buildProgram();
    const names = program.commands.map((c) => c.name());
    for (const expected of [
      'auth',
      'token',
      'view',
      'search',
      'log-completed',
      'trash',
      'review',
      'task',
      'subtask',
      'project',
      'area',
      'heading',
      'tag',
      'smart-list',
      'skill',
    ]) {
      expect(names).toContain(expected);
    }
    const smartListCmd = program.commands.find((c) => c.name() === 'smart-list')!;
    expect(smartListCmd.commands.map((c) => c.name())).toEqual(
      expect.arrayContaining(['list', 'show', 'tasks', 'create', 'update', 'reorder', 'delete']),
    );
  });
});
