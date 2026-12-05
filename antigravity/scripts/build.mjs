import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

execSync('npm run build:ui', { cwd: root, stdio: 'inherit' });
execSync('npm run build:server', { cwd: root, stdio: 'inherit' });
