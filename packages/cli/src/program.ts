import { Command } from 'commander';
import { CLI_VERSION } from './types';
import { registerAuthCommands } from './commands/auth';
import { registerViewCommands } from './commands/views';
import { registerTaskCommands } from './commands/tasks';
import { registerStructureCommands } from './commands/structure';
import { registerSmartListCommands } from './commands/smart-lists';
import { registerSkillCommands } from './commands/skill';

export function buildProgram(): Command {
  const program = new Command();

  program
    .name('taskora')
    .description('Taskora CLI — stateless command-line interface and Agent Skill for Taskora')
    .version(CLI_VERSION)
    .option('--url <url>', 'Taskora server URL (overrides TASKORA_URL and config)')
    .option('--token <token>', 'Personal Access Token (overrides TASKORA_TOKEN and config)')
    .option('--profile <name>', 'Named config profile (overrides TASKORA_PROFILE)')
    .option('--json', 'Output machine-readable JSON (errors go to stderr as JSON)');

  registerAuthCommands(program);
  registerViewCommands(program);
  registerTaskCommands(program);
  registerStructureCommands(program);
  registerSmartListCommands(program);
  registerSkillCommands(program);

  return program;
}
