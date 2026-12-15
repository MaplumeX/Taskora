import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  installSkillToDestinations,
  resolveBundledSkillDir,
  resolveInstallDestinations,
} from './skill';
import { CliError } from '../types';

describe('taskora skill commands', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('resolves bundled skill directory with SKILL.md and references', () => {
    const dir = resolveBundledSkillDir();
    expect(existsSync(path.join(dir, 'SKILL.md'))).toBe(true);
    expect(existsSync(path.join(dir, 'references', 'commands.md'))).toBe(true);
    expect(existsSync(path.join(dir, 'references', 'workflows.md'))).toBe(true);
    expect(existsSync(path.join(dir, 'references', 'domain-glossary.md'))).toBe(true);
  });

  it('resolves target destinations for agents, claude, codex, cursor and all', () => {
    expect(resolveInstallDestinations({ target: 'claude' }, '/home/u')).toEqual([
      '/home/u/.claude/skills/taskora',
    ]);
    expect(resolveInstallDestinations({ target: 'all' }, '/home/u')).toEqual([
      '/home/u/.agents/skills/taskora',
      '/home/u/.claude/skills/taskora',
      '/home/u/.codex/skills/taskora',
      '/home/u/.cursor/skills/taskora',
    ]);
    expect(resolveInstallDestinations({ dir: '/tmp/custom-skill' }, '/home/u')).toEqual([
      path.resolve('/tmp/custom-skill'),
    ]);
    expect(() => resolveInstallDestinations({ target: 'unknown' }, '/home/u')).toThrow(CliError);
  });

  it('installs skill files to destination and enforces --force on overwrite', () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'taskora-skill-install-'));
    tempDirs.push(tmp);
    const dest = path.join(tmp, 'installed-taskora');
    const source = resolveBundledSkillDir();

    const first = installSkillToDestinations(source, [dest], false);
    expect(first).toEqual([{ destination: dest, overwritten: false }]);
    expect(readFileSync(path.join(dest, 'SKILL.md'), 'utf8')).toContain('name: taskora');
    expect(existsSync(path.join(dest, 'references', 'commands.md'))).toBe(true);

    // Without --force, refuses to overwrite
    expect(() => installSkillToDestinations(source, [dest], false)).toThrow(CliError);

    // With --force, overwrites cleanly
    const second = installSkillToDestinations(source, [dest], true);
    expect(second).toEqual([{ destination: dest, overwritten: true }]);
  });
});
