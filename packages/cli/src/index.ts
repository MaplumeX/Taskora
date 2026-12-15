import { buildProgram } from './program';
import { printError } from './output';

const program = buildProgram();

try {
  await program.parseAsync(process.argv);
} catch (error) {
  const jsonMode = process.argv.includes('--json');
  const code = printError(error, jsonMode);
  process.exit(code);
}
