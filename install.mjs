import { spawnSync } from 'node:child_process';
import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const localAppData = process.env.LOCALAPPDATA;
const windows = process.platform === 'win32';
const install = process.argv[2] === '--install';
const marketplaceName = 'local-linear-board';
const pluginId = 'linear-board@' + marketplaceName;

function findExecutable(name, extraPaths) {
  const binary = windows ? name + '.exe' : name;
  const paths = (process.env.PATH ?? '').split(delimiter)
    .map((directory) => directory.replace(/^"|"$/g, '')).filter(isAbsolute);
  return [...extraPaths, ...paths.map((directory) => join(directory, binary))].find((file) => {
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function run(command, args, json = true) {
  const result = spawnSync(command, args, {
    cwd: homedir(), encoding: 'utf8', windowsHide: true, timeout: 60_000,
  });
  if (result.error || result.status !== 0) {
    const reason = result.error?.message ?? (result.stderr?.trim() || 'exit code ' + result.status);
    throw new Error(args.slice(0, 3).join(' ') + ' 執行失敗。' + reason);
  }
  return json ? JSON.parse(result.stdout) : result.stdout.trim();
}

function desktopCodexPath() {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const found = run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '$p = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1; if ($p) { Join-Path $p.InstallLocation "app/resources/codex.exe" }'], false);
    return found ? [found] : [];
  } catch {
    return [];
  }
}

function normalizedPath(path) {
  const normalized = resolve(path);
  return windows
    ? normalized.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
    : normalized;
}

function sameOrNewer(installedVersion, requestedVersion) {
  const installed = /^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(installedVersion ?? '');
  if (!installed) throw new Error('無法比較已安裝插件嘅版本。');
  const requested = requestedVersion.split('.').map(Number);
  for (const [index, number] of requested.entries()) {
    const difference = Number(installed[index + 1]) - number;
    if (difference !== 0) return difference > 0;
  }
  return !installed[4];
}

function writeRepoPointer() {
  if (!existsSync(join(root, '.git'))) return;
  const pointer = JSON.stringify({ repoDir: resolve(root), updatedAt: new Date().toISOString() }, null, 2) + '\n';
  const userConfigDir = join(homedir(), '.config', 'linear-board');
  mkdirSync(userConfigDir, { recursive: true });
  writeFileSync(join(userConfigDir, 'repo-source.json'), pointer, 'utf8');
  const agyTarget = join(homedir(), '.gemini', 'config', 'plugins', 'linear-board');
  if (existsSync(agyTarget)) {
    writeFileSync(join(agyTarget, 'repo-source.json'), pointer, 'utf8');
  }
}

function manifestVersion(relativePath) {
  return JSON.parse(readFileSync(join(root, relativePath), 'utf8')).version;
}

function installCodex(codex) {
  const version = manifestVersion('codex/.codex-plugin/plugin.json');
  const findInstalled = () => run(codex, ['plugin', 'list', '--json']).installed.find((entry) => entry.pluginId === pluginId);
  const installed = findInstalled();
  if (installed && sameOrNewer(installed.version, version)) {
    console.log('Codex：已安裝 Linear Board ' + installed.version + (installed.enabled ? '。' : '（停用）。'));
    return;
  }

  const market = run(codex, ['plugin', 'marketplace', 'list', '--json']).marketplaces
    .find((entry) => entry.name === marketplaceName);
  if (market && normalizedPath(market.root) !== normalizedPath(root)) {
    throw new Error('同名 marketplace 已指向 ' + market.root + '。如需更新，請更新原有來源或喺 Explore 處理。');
  }
  if (!market?.marketplaceSource) run(codex, ['plugin', 'marketplace', 'add', root, '--json']);
  run(codex, ['plugin', 'add', pluginId, '--json']);
  const added = findInstalled();
  if (added?.version !== version) throw new Error('未能確認已安裝嘅 Codex 插件版本。');
  console.log('Codex：已安裝 Linear Board ' + version + '。喺 Explore 可以固定到左側欄。');
}

function installAntigravity(agy, desktopApp) {
  const version = manifestVersion('antigravity/plugin.json');
  if (!agy && desktopApp) {
    // Antigravity App also scans the documented global plugin directory.
    const config = join(homedir(), '.gemini', 'config');
    const plugins = join(config, 'plugins');
    const target = join(plugins, 'linear-board');
    if (existsSync(target)) {
      const existing = JSON.parse(readFileSync(join(target, 'plugin.json'), 'utf8'));
      if (existing.name === 'linear-board' && sameOrNewer(existing.version, version)) {
        console.log('Antigravity：已安裝 Linear Board ' + existing.version + '。');
        return;
      }
      throw new Error('已有舊版或同名目錄。請用 agy 或 Antigravity 嘅本機插件管理更新。');
    }
    mkdirSync(plugins, { recursive: true });
    const staging = mkdtempSync(join(config, '.linear-board-'));
    try {
      cpSync(join(root, 'antigravity'), staging, { recursive: true });
      renameSync(staging, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    console.log('Antigravity：已安裝 Linear Board ' + version + '。喺 Customizations → Installed 設定 API key。');
    return;
  }
  const findInstalled = () => run(agy, ['plugin', 'list', '--json']).find((entry) => entry.name === 'linear-board');
  const installed = findInstalled();
  if (installed && sameOrNewer(installed.version, version)) {
    console.log('Antigravity：已安裝 Linear Board ' + installed.version + (installed.enabled ? '。' : '（停用）。'));
    return;
  }
  run(agy, ['plugin', 'install', join(root, 'antigravity')], false);
  const added = findInstalled();
  if (added?.version !== version) throw new Error('未能確認已安裝嘅 Antigravity 插件版本。');
  console.log('Antigravity：已安裝 Linear Board ' + version + '。喺 Customizations → Installed 設定 API key。');
}

if (process.argv.length > (install ? 3 : 2)) {
  console.error('用法：node install.mjs [--install]');
  process.exit(1);
}

const codex = windows ? findExecutable('codex', [
  ...desktopCodexPath(),
  ...(localAppData ? [join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')] : []),
]) : undefined;
const agy = findExecutable('agy', windows
  ? (localAppData ? [join(localAppData, 'agy', 'bin', 'agy.exe')] : [])
  : [join(homedir(), '.local', 'bin', 'agy')]);
const appRoots = [localAppData && join(localAppData, 'Programs'), process.env.ProgramFiles].filter(Boolean);
const antigravityApp = windows
  ? findExecutable('Antigravity', appRoots.map((directory) => join(directory, 'antigravity', 'Antigravity.exe')))
  : undefined;

for (const host of [
  { name: 'Codex', command: codex, apply: installCodex, manual: windows ? '可以喺 Codex 嘅 Explore 安裝，或者將 codex.exe 加入 PATH。' : '呢個 Codex 版本適用於 Windows。' },
  { name: 'Antigravity', command: agy ?? antigravityApp, apply: () => installAntigravity(agy, antigravityApp), manual: '可用 README 嘅本機安裝方法。' },
]) {
  if (!host.command) {
    console.log(host.name + '：搵唔到支援嘅 CLI。' + host.manual);
  } else if (!install) {
    console.log(host.name + '：已偵測到 ' + host.command);
  } else {
    try {
      host.apply(host.command);
    } catch (error) {
      console.error(host.name + '：' + error.message);
      process.exitCode = 1;
    }
  }
}

if (!install) console.log('執行 node install.mjs --install，為偵測到嘅平台安裝。');
else if (!codex && !agy && !antigravityApp) process.exitCode = 1;
else writeRepoPointer();
