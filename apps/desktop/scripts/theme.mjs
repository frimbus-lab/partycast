// Runs the theme tools in src/main/themes/cli.ts through Vite, which resolves their
// TypeScript and the bundled theme files: `check <file>` or `schema <output>`.
import { resolve } from 'node:path';

import { runnerImport } from 'vite';

const root = resolve(import.meta.dirname, '..');
const [command, target] = process.argv.slice(2);
if (!target || (command !== 'check' && command !== 'schema')) {
  console.error('Usage: theme.mjs check <theme.json> | theme.mjs schema <output.json>');
  process.exit(2);
}
const { module } = await runnerImport(resolve(root, 'src/main/themes/cli.ts'), {
  root,
  configFile: false,
  logLevel: 'silent',
});
const path = resolve(process.env.INIT_CWD ?? process.cwd(), target);
const report =
  command === 'check' ? await module.checkThemeFile(path) : await module.writeThemeSchema(path);
for (const line of report.lines) {
  console.log(line);
}
process.exitCode = report.code;
