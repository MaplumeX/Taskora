import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(DIR, 'package.json'), 'utf8'));

mkdirSync(path.join(DIR, 'dist'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(DIR, 'src/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(DIR, 'dist/cli.mjs'),
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __taskoraCreateRequire } from 'node:module';",
      'const require = __taskoraCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  define: {
    __TASKORA_CLI_VERSION__: JSON.stringify(pkg.version),
  },
});

chmodSync(path.join(DIR, 'dist/cli.mjs'), 0o755);

// Copy repo-level skills/taskora into package assets for npm distribution.
const skillSource = path.join(ROOT, 'skills', 'taskora');
const skillDest = path.join(DIR, 'assets', 'skill');
if (existsSync(skillSource)) {
  rmSync(skillDest, { recursive: true, force: true });
  mkdirSync(path.dirname(skillDest), { recursive: true });
  cpSync(skillSource, skillDest, { recursive: true });
}
