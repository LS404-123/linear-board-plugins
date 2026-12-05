import { cpSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = join(homedir(), '.gemini', 'config', 'plugins', 'linear-board');

execSync('npm run build', { cwd: root, stdio: 'inherit' });

mkdirSync(target, { recursive: true });

for (const file of ['plugin.json', 'mcp_config.json', 'README.md']) {
  cpSync(join(root, file), join(target, file), { force: true });
}
for (const dir of ['assets', 'skills', 'dist']) {
  cpSync(join(root, dir), join(target, dir), { recursive: true, force: true });
}

console.log(`Synced linear-board plugin to ${target}`);
