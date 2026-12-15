import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { printResult } from '../output';
import { CliError, EXIT_CODES } from '../types';
import { getGlobalOptions } from './context';

export type SkillTarget = 'agents' | 'claude' | 'codex' | 'cursor' | 'all';

const TARGET_SUBDIRS: Record<Exclude<SkillTarget, 'all'>, string[]> = {
  agents: ['.agents', 'skills', 'taskora'],
  claude: ['.claude', 'skills', 'taskora'],
  codex: ['.codex', 'skills', 'taskora'],
  cursor: ['.cursor', 'skills', 'taskora'],
};

export function resolveBundledSkillDir(moduleUrl: string = import.meta.url): string {
  const here = path.dirname(fileURLToPath(moduleUrl));
  const candidates = [
    // Bundled inside npm package (dist/cli.mjs -> ../assets/skill)
    path.resolve(here, '..', 'assets', 'skill'),
    // Dev / test from packages/cli/src/commands -> ../../../../skills/taskora
    path.resolve(here, '..', '..', '..', '..', 'skills', 'taskora'),
    // Dev / test from packages/cli/src -> ../../../skills/taskora
    path.resolve(here, '..', '..', '..', 'skills', 'taskora'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'SKILL.md'))) {
      return dir;
    }
  }
  throw new CliError(
    'Bundled Taskora Agent Skill assets were not found. Rebuild @maplume/taskora-cli or reinstall the package.',
    EXIT_CODES.ERROR,
    'SKILL_MISSING',
  );
}

export function resolveInstallDestinations(
  options: { target?: string; dir?: string },
  home: string = homedir(),
): string[] {
  if (options.dir) {
    return [path.resolve(options.dir)];
  }
  const target = (options.target ?? 'agents') as SkillTarget;
  if (target === 'all') {
    return (Object.keys(TARGET_SUBDIRS) as Array<Exclude<SkillTarget, 'all'>>).map((key) =>
      path.join(home, ...TARGET_SUBDIRS[key]),
    );
  }
  if (!(target in TARGET_SUBDIRS)) {
    throw new CliError(
      `Unknown skill target "${target}". Expected one of: agents, claude, codex, cursor, all`,
      EXIT_CODES.USAGE,
      'INVALID_TARGET',
    );
  }
  return [path.join(home, ...TARGET_SUBDIRS[target])];
}

export function installSkillToDestinations(
  sourceDir: string,
  destinations: string[],
  force = false,
): Array<{ destination: string; overwritten: boolean }> {
  const results: Array<{ destination: string; overwritten: boolean }> = [];
  for (const dest of destinations) {
    const exists = existsSync(dest);
    if (exists && !force) {
      throw new CliError(
        `Destination already exists: ${dest}. Pass --force to overwrite.`,
        EXIT_CODES.USAGE,
        'DESTINATION_EXISTS',
      );
    }
    if (exists) {
      rmSync(dest, { recursive: true, force: true });
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(sourceDir, dest, { recursive: true });
    results.push({ destination: dest, overwritten: exists });
  }
  return results;
}

export function registerSkillCommands(program: Command): void {
  const skill = program.command('skill').description('Inspect or install the Taskora Agent Skill');

  skill
    .command('path')
    .description('Print the directory path of the bundled Taskora Agent Skill')
    .action((_opts, cmd: Command) => {
      const { json } = getGlobalOptions(cmd);
      const skillDir = resolveBundledSkillDir();
      printResult({ path: skillDir, skillFile: path.join(skillDir, 'SKILL.md') }, Boolean(json), () => skillDir);
    });

  skill
    .command('install')
    .description('Install the bundled Taskora Agent Skill to an agent skills directory')
    .option('--target <target>', 'agents | claude | codex | cursor | all', 'agents')
    .option('--dir <path>', 'Custom destination directory (overrides --target)')
    .option('--force', 'Overwrite existing installed skill directory')
    .action((opts: { target?: string; dir?: string; force?: boolean }, cmd: Command) => {
      const { json } = getGlobalOptions(cmd);
      const sourceDir = resolveBundledSkillDir();
      const destinations = resolveInstallDestinations(opts);
      const installed = installSkillToDestinations(sourceDir, destinations, Boolean(opts.force));
      printResult(
        { ok: true, source: sourceDir, installed },
        Boolean(json),
        () =>
          installed
            .map((entry) => `Installed Taskora skill to ${entry.destination}`)
            .join('\n'),
      );
    });
}
