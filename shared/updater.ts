import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MARKETPLACE_NAME = 'local-linear-board';
const CODEX_PLUGIN_ID = `linear-board@${MARKETPLACE_NAME}`;
const CHECK_COOLDOWN_MS = 5 * 60_000;
const GIT_TIMEOUT_MS = 15_000;
const CODEX_TIMEOUT_MS = 45_000;
const WINDOWS = process.platform === 'win32';

export type HostKind = 'antigravity' | 'codex';

export interface UpdateHostStatus {
  installed: boolean;
  version: string | null;
  repoVersion: string | null;
  outOfSync: boolean;
  pointsElsewhere?: boolean;
}

export interface UpdateStatus {
  supported: boolean;
  hasUpdate: boolean;
  repoDir: string | null;
  branch: string | null;
  currentVersion: string;
  remoteVersion: string | null;
  localCommit: string | null;
  remoteCommit: string | null;
  behindCount: number;
  aheadCount: number;
  latestSubject: string | null;
  isDirty: boolean;
  localOutOfSync: boolean;
  hosts: {
    antigravity: UpdateHostStatus;
    codex: UpdateHostStatus;
  };
  checkedAt: string;
  error?: string;
}

export interface UpdateApplyResult {
  ok: boolean;
  pulled: boolean;
  previousCommit: string | null;
  newCommit: string | null;
  updatedHosts: HostKind[];
  skippedHosts: string[];
  antigravityRefreshed: boolean;
  needsReopen: boolean;
  message: string;
  status?: UpdateStatus;
}

export interface UpdaterOptions {
  host: HostKind;
  currentVersion: string;
  moduleDir: string;
  repoDir?: string;
  remote?: string;
  branch?: string;
  antigravityDir?: string;
  userConfigDir?: string;
  codexCommand?: string | null;
  gitCommand?: string;
  cooldownMs?: number;
}

interface CodexInstalledEntry {
  pluginId: string;
  version?: string;
  enabled?: boolean;
  marketplaceName?: string;
}

interface CodexMarketplaceEntry {
  name: string;
  root?: string;
  marketplaceSource?: { sourceType?: string; source?: string };
}

function normalizedPath(p: string): string {
  const resolved = path.resolve(p);
  return WINDOWS
    ? resolved.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
    : resolved;
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function fileSha256(filePath: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function distFilesDiffer(repoDistDir: string, installedDistDir: string): boolean {
  for (const name of ['app.html', 'server.mjs']) {
    const repoHash = fileSha256(path.join(repoDistDir, name));
    if (!repoHash) continue;
    const installedHash = fileSha256(path.join(installedDistDir, name));
    if (installedHash !== repoHash) return true;
  }
  return false;
}

export function isValidLinearBoardRepo(dir: string): boolean {
  return (
    existsSync(path.join(dir, '.git')) &&
    existsSync(path.join(dir, 'antigravity', 'plugin.json')) &&
    existsSync(path.join(dir, 'codex', '.codex-plugin', 'plugin.json'))
  );
}

function findExecutable(name: string, extraPaths: string[] = []): string | null {
  const binary = WINDOWS ? `${name}.exe` : name;
  const pathDirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter((dir) => path.isAbsolute(dir));

  for (const candidate of [...extraPaths, ...pathDirs.map((dir) => path.join(dir, binary))]) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep searching
    }
  }
  return null;
}

async function resolveCodexExecutable(explicit?: string | null): Promise<string | null> {
  if (explicit !== undefined) return explicit;
  const localAppData = process.env.LOCALAPPDATA;
  const extraPaths: string[] = [];
  if (WINDOWS && localAppData) {
    extraPaths.push(path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'));
  }
  const direct = findExecutable('codex', extraPaths);
  if (direct) return direct;

  if (!WINDOWS) return null;
  const powershell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  try {
    const { stdout } = await execFileAsync(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$p = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1; if ($p) { Join-Path $p.InstallLocation "app/resources/codex.exe" }',
      ],
      { windowsHide: true, timeout: 5_000, encoding: 'utf8' },
    );
    const found = stdout.trim();
    if (found && existsSync(found)) return found;
  } catch {
    // ignore if Appx lookup fails
  }
  return null;
}

async function runExec(
  command: string,
  args: string[],
  options: { cwd?: string; timeout?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(command, args, {
    cwd: options.cwd ?? homedir(),
    timeout: options.timeout ?? GIT_TIMEOUT_MS,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
}

async function runCodexJson<T>(codexBin: string, args: string[]): Promise<T> {
  const { stdout } = await runExec(codexBin, args, { timeout: CODEX_TIMEOUT_MS });
  return JSON.parse(stdout) as T;
}

function getDefaultUserConfigDir(): string {
  return path.join(homedir(), '.config', 'linear-board');
}

function getDefaultAntigravityDir(): string {
  return path.join(homedir(), '.gemini', 'config', 'plugins', 'linear-board');
}

export function saveRepoSourcePointer(
  repoDir: string,
  antigravityDir = getDefaultAntigravityDir(),
  userConfigDir = getDefaultUserConfigDir(),
): void {
  const payload = JSON.stringify(
    { repoDir: path.resolve(repoDir), updatedAt: new Date().toISOString() },
    null,
    2,
  ) + '\n';

  try {
    mkdirSync(userConfigDir, { recursive: true });
    writeFileSync(path.join(userConfigDir, 'repo-source.json'), payload, 'utf8');
  } catch {
    // non-fatal
  }

  if (existsSync(antigravityDir)) {
    try {
      writeFileSync(path.join(antigravityDir, 'repo-source.json'), payload, 'utf8');
    } catch {
      // non-fatal
    }
  }
}

export async function discoverRepoDir(options: {
  repoDir?: string;
  moduleDir: string;
  userConfigDir?: string;
  codexCommand?: string | null;
}): Promise<string | null> {
  const candidates: string[] = [];

  if (options.repoDir) candidates.push(options.repoDir);
  if (process.env.LINEAR_BOARD_REPO) candidates.push(process.env.LINEAR_BOARD_REPO);

  // Walk up from running script (works when running directly inside repo checkout).
  let cursor = path.resolve(options.moduleDir);
  for (let i = 0; i < 6; i++) {
    candidates.push(cursor);
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  // Read pointer next to plugin root (Antigravity installed dir).
  const pluginRoot = path.resolve(options.moduleDir, '..');
  const pluginPointer = readJsonSafe<{ repoDir?: string }>(path.join(pluginRoot, 'repo-source.json'));
  if (pluginPointer?.repoDir) candidates.push(pluginPointer.repoDir);

  // Read shared user-level pointer (works across both Antigravity & Codex cache versions).
  const userConfigDir = options.userConfigDir ?? getDefaultUserConfigDir();
  const userPointer = readJsonSafe<{ repoDir?: string }>(path.join(userConfigDir, 'repo-source.json'));
  if (userPointer?.repoDir) candidates.push(userPointer.repoDir);

  for (const candidate of candidates) {
    if (candidate && isValidLinearBoardRepo(candidate)) {
      return path.resolve(candidate);
    }
  }

  // Fallback: inspect Codex marketplace root if Codex CLI is available.
  const codexBin = await resolveCodexExecutable(options.codexCommand);
  if (codexBin) {
    try {
      const result = await runCodexJson<{ marketplaces?: CodexMarketplaceEntry[] }>(codexBin, [
        'plugin',
        'marketplace',
        'list',
        '--json',
      ]);
      const market = result.marketplaces?.find((m) => m.name === MARKETPLACE_NAME);
      if (market?.root && isValidLinearBoardRepo(market.root)) {
        return path.resolve(market.root);
      }
    } catch {
      // ignore fallback errors
    }
  }

  return null;
}

function readManifestVersion(filePath: string): string | null {
  const data = readJsonSafe<{ version?: string }>(filePath);
  return typeof data?.version === 'string' ? data.version : null;
}

function inspectAntigravityHost(repoDir: string, antigravityDir: string): UpdateHostStatus {
  const repoRoot = path.join(repoDir, 'antigravity');
  const repoVersion = readManifestVersion(path.join(repoRoot, 'plugin.json'));
  const installedVersion = readManifestVersion(path.join(antigravityDir, 'plugin.json'));
  const installed = installedVersion !== null;

  if (!installed) {
    return { installed: false, version: null, repoVersion, outOfSync: false };
  }

  const outOfSync =
    installedVersion !== repoVersion ||
    distFilesDiffer(path.join(repoRoot, 'dist'), path.join(antigravityDir, 'dist'));

  return { installed: true, version: installedVersion, repoVersion, outOfSync };
}

async function inspectCodexHost(
  repoDir: string,
  codexBin: string | null,
): Promise<UpdateHostStatus> {
  const repoRoot = path.join(repoDir, 'codex');
  const repoVersion = readManifestVersion(path.join(repoRoot, '.codex-plugin', 'plugin.json'));

  if (!codexBin) {
    return { installed: false, version: null, repoVersion, outOfSync: false };
  }

  try {
    const [listData, marketData] = await Promise.all([
      runCodexJson<{ installed?: CodexInstalledEntry[] }>(codexBin, ['plugin', 'list', '--json']),
      runCodexJson<{ marketplaces?: CodexMarketplaceEntry[] }>(codexBin, [
        'plugin',
        'marketplace',
        'list',
        '--json',
      ]),
    ]);

    const installed = listData.installed?.find((entry) => entry.pluginId === CODEX_PLUGIN_ID);
    const market = marketData.marketplaces?.find((entry) => entry.name === MARKETPLACE_NAME);
    const pointsElsewhere = Boolean(
      market?.root && normalizedPath(market.root) !== normalizedPath(repoDir),
    );

    if (!installed) {
      return {
        installed: false,
        version: null,
        repoVersion,
        outOfSync: pointsElsewhere,
        pointsElsewhere,
      };
    }

    const installedVersion = installed.version ?? null;
    let distOutOfSync = false;
    if (installedVersion) {
      const cacheDist = path.join(
        homedir(),
        '.codex',
        'plugins',
        'cache',
        MARKETPLACE_NAME,
        'linear-board',
        installedVersion,
        'dist',
      );
      if (existsSync(cacheDist)) {
        distOutOfSync = distFilesDiffer(path.join(repoRoot, 'dist'), cacheDist);
      }
    }

    const outOfSync =
      pointsElsewhere ||
      installedVersion !== repoVersion ||
      distOutOfSync;

    return {
      installed: true,
      version: installedVersion,
      repoVersion,
      outOfSync,
      pointsElsewhere,
    };
  } catch {
    return { installed: false, version: null, repoVersion, outOfSync: false };
  }
}

export function syncAntigravityPluginInPlace(
  repoDir: string,
  antigravityDir = getDefaultAntigravityDir(),
  userConfigDir = getDefaultUserConfigDir(),
): void {
  const sourceDir = path.join(repoDir, 'antigravity');
  mkdirSync(antigravityDir, { recursive: true });

  for (const file of ['plugin.json', 'mcp_config.json', 'README.md']) {
    const src = path.join(sourceDir, file);
    if (existsSync(src)) {
      cpSync(src, path.join(antigravityDir, file), { force: true });
    }
  }
  for (const dir of ['assets', 'skills', 'dist']) {
    const src = path.join(sourceDir, dir);
    if (existsSync(src)) {
      cpSync(src, path.join(antigravityDir, dir), { recursive: true, force: true });
    }
  }

  saveRepoSourcePointer(repoDir, antigravityDir, userConfigDir);
}

async function tryRefreshAntigravityMcp(): Promise<boolean> {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!address || !csrfToken) return false;

  try {
    const response = await fetch(
      `http://${address}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-codeium-csrf-token': csrfToken,
        },
        body: JSON.stringify({ serverName: 'linear-board_board' }),
        signal: AbortSignal.timeout(3_000),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

async function syncCodexPlugin(codexBin: string, repoDir: string): Promise<void> {
  const repoVersion = readManifestVersion(path.join(repoDir, 'codex', '.codex-plugin', 'plugin.json'));
  const [listData, marketData] = await Promise.all([
    runCodexJson<{ installed?: CodexInstalledEntry[] }>(codexBin, ['plugin', 'list', '--json']),
    runCodexJson<{ marketplaces?: CodexMarketplaceEntry[] }>(codexBin, [
      'plugin',
      'marketplace',
      'list',
      '--json',
    ]),
  ]);

  const installed = listData.installed?.find((entry) => entry.pluginId === CODEX_PLUGIN_ID);
  const market = marketData.marketplaces?.find((entry) => entry.name === MARKETPLACE_NAME);
  const pointsElsewhere = Boolean(
    market?.root && normalizedPath(market.root) !== normalizedPath(repoDir),
  );

  // Release Windows directory handle if this MCP server was launched with cwd inside Codex's plugin cache.
  const releaseCacheCwd = () => {
    try {
      const cacheRoot = normalizedPath(path.join(homedir(), '.codex', 'plugins', 'cache'));
      if (normalizedPath(process.cwd()).startsWith(cacheRoot)) {
        process.chdir(homedir());
      }
    } catch {
      // ignore
    }
  };

  if (pointsElsewhere) {
    releaseCacheCwd();
    if (installed) {
      await runCodexJson(codexBin, ['plugin', 'remove', CODEX_PLUGIN_ID, '--json']);
    }
    await runCodexJson(codexBin, ['plugin', 'marketplace', 'remove', MARKETPLACE_NAME, '--json']);
    await runCodexJson(codexBin, ['plugin', 'marketplace', 'add', repoDir, '--json']);
    await runCodexJson(codexBin, ['plugin', 'add', CODEX_PLUGIN_ID, '--json']);
  } else {
    if (!market) {
      await runCodexJson(codexBin, ['plugin', 'marketplace', 'add', repoDir, '--json']);
    }
    if (installed && installed.version === repoVersion) {
      // Re-install so cached dist/app.html & server.mjs refresh even when version number is unchanged.
      releaseCacheCwd();
      await runCodexJson(codexBin, ['plugin', 'remove', CODEX_PLUGIN_ID, '--json']);
    }
    await runCodexJson(codexBin, ['plugin', 'add', CODEX_PLUGIN_ID, '--json']);
  }

  const after = await runCodexJson<{ installed?: CodexInstalledEntry[] }>(codexBin, [
    'plugin',
    'list',
    '--json',
  ]);
  const added = after.installed?.find((entry) => entry.pluginId === CODEX_PLUGIN_ID);
  if (!added || (repoVersion && added.version !== repoVersion)) {
    throw new Error(
      `Codex plugin version mismatch after update (expected ${repoVersion ?? 'unknown'}, got ${added?.version ?? 'none'}).`,
    );
  }
}

export function createBoardUpdater(options: UpdaterOptions) {
  const remote = options.remote ?? 'origin';
  const targetBranch = options.branch ?? 'main';
  const antigravityDir = options.antigravityDir ?? getDefaultAntigravityDir();
  const userConfigDir = options.userConfigDir ?? getDefaultUserConfigDir();
  const cooldownMs = options.cooldownMs ?? CHECK_COOLDOWN_MS;
  const gitBin = options.gitCommand ?? findExecutable('git') ?? 'git';

  let cachedCheck: { status: UpdateStatus; timestamp: number } | null = null;
  let applyInFlight: Promise<UpdateApplyResult> | null = null;

  async function git(repoDir: string, args: string[]): Promise<string> {
    const { stdout } = await runExec(gitBin, ['-C', repoDir, ...args], {
      cwd: repoDir,
      timeout: GIT_TIMEOUT_MS,
    });
    return stdout.trim();
  }

  async function checkForUpdate(params: { force?: boolean } = {}): Promise<UpdateStatus> {
    const now = Date.now();
    if (
      !params.force &&
      cachedCheck &&
      !cachedCheck.status.error &&
      now - cachedCheck.timestamp < cooldownMs
    ) {
      return cachedCheck.status;
    }

    const checkedAt = new Date(now).toISOString();
    const repoDir = await discoverRepoDir({
      repoDir: options.repoDir,
      moduleDir: options.moduleDir,
      userConfigDir,
      codexCommand: options.codexCommand,
    });

    const emptyHost: UpdateHostStatus = {
      installed: false,
      version: null,
      repoVersion: null,
      outOfSync: false,
    };

    if (!repoDir) {
      const unsupported: UpdateStatus = {
        supported: false,
        hasUpdate: false,
        repoDir: null,
        branch: null,
        currentVersion: options.currentVersion,
        remoteVersion: null,
        localCommit: null,
        remoteCommit: null,
        behindCount: 0,
        aheadCount: 0,
        latestSubject: null,
        isDirty: false,
        localOutOfSync: false,
        hosts: { antigravity: emptyHost, codex: emptyHost },
        checkedAt,
        error: 'Local Linear Board Git repository not found. Run install.mjs or deploy.mjs once to link it.',
      };
      return unsupported;
    }

    let fetchError: string | undefined;
    try {
      await git(repoDir, ['fetch', remote, targetBranch, '--quiet']);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fetchError = `Git fetch failed: ${msg.split('\n')[0]}`;
    }

    const remoteRef = `${remote}/${targetBranch}`;
    let branch: string | null = null;
    let localCommit: string | null = null;
    let remoteCommit: string | null = null;
    let aheadCount = 0;
    let behindCount = 0;
    let latestSubject: string | null = null;
    let isDirty = false;
    let remoteVersion: string | null = null;

    try {
      branch = await git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
      localCommit = await git(repoDir, ['rev-parse', '--short', 'HEAD']);
      const porcelain = await git(repoDir, ['status', '--porcelain']);
      isDirty = porcelain.length > 0;
    } catch (err) {
      fetchError ??= err instanceof Error ? err.message : String(err);
    }

    try {
      remoteCommit = await git(repoDir, ['rev-parse', '--short', remoteRef]);
      const counts = await git(repoDir, ['rev-list', '--left-right', '--count', `HEAD...${remoteRef}`]);
      const [aheadStr, behindStr] = counts.split(/\s+/);
      aheadCount = Number(aheadStr) || 0;
      behindCount = Number(behindStr) || 0;
      latestSubject = await git(repoDir, ['log', '-1', '--format=%s', remoteRef]);

      const manifestRel =
        options.host === 'codex' ? 'codex/.codex-plugin/plugin.json' : 'antigravity/plugin.json';
      const manifestRaw = await git(repoDir, ['show', `${remoteRef}:${manifestRel}`]);
      const parsed = JSON.parse(manifestRaw) as { version?: string };
      remoteVersion = typeof parsed.version === 'string' ? parsed.version : null;
    } catch {
      // Remote ref may not exist yet on first offline check; leave remote fields null.
    }

    const codexBin = await resolveCodexExecutable(options.codexCommand);
    const antigravityStatus = inspectAntigravityHost(repoDir, antigravityDir);
    const codexStatus = await inspectCodexHost(repoDir, codexBin);

    const hostRepoVersion =
      options.host === 'codex' ? codexStatus.repoVersion : antigravityStatus.repoVersion;
    const localOutOfSync = antigravityStatus.outOfSync || codexStatus.outOfSync;
    const hasUpdate = behindCount > 0 || localOutOfSync;

    const status: UpdateStatus = {
      supported: true,
      hasUpdate,
      repoDir,
      branch,
      currentVersion: options.currentVersion,
      remoteVersion: remoteVersion ?? hostRepoVersion,
      localCommit,
      remoteCommit,
      behindCount,
      aheadCount,
      latestSubject,
      isDirty,
      localOutOfSync,
      hosts: {
        antigravity: antigravityStatus,
        codex: codexStatus,
      },
      checkedAt,
      error: fetchError,
    };

    cachedCheck = { status, timestamp: Date.now() };
    return status;
  }

  async function applyUpdate(): Promise<UpdateApplyResult> {
    if (applyInFlight) return applyInFlight;

    applyInFlight = (async (): Promise<UpdateApplyResult> => {
      const before = await checkForUpdate({ force: true });
      if (!before.supported || !before.repoDir) {
        return {
          ok: false,
          pulled: false,
          previousCommit: null,
          newCommit: null,
          updatedHosts: [],
          skippedHosts: [],
          antigravityRefreshed: false,
          needsReopen: false,
          message: before.error ?? 'Local Linear Board Git repository not found.',
          status: before,
        };
      }

      const repoDir = before.repoDir;
      let pulled = false;

      if (before.behindCount > 0) {
        if (before.branch !== targetBranch) {
          return {
            ok: false,
            pulled: false,
            previousCommit: before.localCommit,
            newCommit: before.localCommit,
            updatedHosts: [],
            skippedHosts: [],
            antigravityRefreshed: false,
            needsReopen: false,
            message: `Current branch is "${before.branch ?? 'detached'}". Switch to "${targetBranch}" before pulling updates.`,
            status: before,
          };
        }
        if (before.isDirty) {
          return {
            ok: false,
            pulled: false,
            previousCommit: before.localCommit,
            newCommit: before.localCommit,
            updatedHosts: [],
            skippedHosts: [],
            antigravityRefreshed: false,
            needsReopen: false,
            message: `Uncommitted local edits detected in ${repoDir}. Commit or stash them before pulling from GitHub.`,
            status: before,
          };
        }

        try {
          await git(repoDir, ['pull', '--ff-only', remote, targetBranch]);
          pulled = true;
        } catch (err) {
          const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
          return {
            ok: false,
            pulled: false,
            previousCommit: before.localCommit,
            newCommit: before.localCommit,
            updatedHosts: [],
            skippedHosts: [],
            antigravityRefreshed: false,
            needsReopen: false,
            message: `Fast-forward pull failed: ${reason}`,
            status: before,
          };
        }
      }

      const updatedHosts: HostKind[] = [];
      const skippedHosts: string[] = [];
      let antigravityRefreshed = false;

      // 1. Sync Antigravity plugin if installed (or if running inside Antigravity).
      if (options.host === 'antigravity' || before.hosts.antigravity.installed) {
        try {
          syncAntigravityPluginInPlace(repoDir, antigravityDir, userConfigDir);
          updatedHosts.push('antigravity');
          antigravityRefreshed = await tryRefreshAntigravityMcp();
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          skippedHosts.push(`Antigravity (${reason})`);
        }
      } else {
        skippedHosts.push('Antigravity (not installed)');
      }

      // 2. Sync Codex plugin if Codex CLI is available.
      const codexBin = await resolveCodexExecutable(options.codexCommand);
      if (codexBin) {
        try {
          await syncCodexPlugin(codexBin, repoDir);
          saveRepoSourcePointer(repoDir, antigravityDir, userConfigDir);
          updatedHosts.push('codex');
        } catch (err) {
          const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
          skippedHosts.push(`Codex (${reason})`);
        }
      } else if (options.host === 'codex') {
        skippedHosts.push('Codex (codex CLI not found)');
      }

      cachedCheck = null;
      const after = await checkForUpdate({ force: true });

      const ok = updatedHosts.length > 0;
      const hostLabel = updatedHosts
        .map((h) => (h === 'antigravity' ? 'Antigravity' : 'Codex'))
        .join(' & ');

      const parts: string[] = [];
      if (pulled && after.localCommit) {
        parts.push(`Pulled ${after.localCommit}`);
      }
      if (hostLabel) {
        parts.push(`Updated ${hostLabel}`);
      }
      if (skippedHosts.length > 0) {
        parts.push(`Skipped: ${skippedHosts.join(', ')}`);
      }
      if (ok) {
        parts.push('Reopen Linear Board to load the latest UI.');
      }

      return {
        ok,
        pulled,
        previousCommit: before.localCommit,
        newCommit: after.localCommit,
        updatedHosts,
        skippedHosts,
        antigravityRefreshed,
        needsReopen: ok,
        message: parts.join(' · ') || 'No targets updated.',
        status: after,
      };
    })();

    try {
      return await applyInFlight;
    } finally {
      applyInFlight = null;
    }
  }

  return {
    checkForUpdate,
    applyUpdate,
  };
}
