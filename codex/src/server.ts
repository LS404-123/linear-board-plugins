import { readFileSync, realpathSync } from 'node:fs';
import { constants, generateKeyPairSync, privateDecrypt, type KeyObject } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { createLinearClient, LinearAuthError, resolveApiKey } from './linear.js';
import { createKeyStore } from './keyStore.js';
import type { BoardPayload } from './shared.js';
import { BOARD_VERSION } from './shared.js';
import { createBoardUpdater } from '../../shared/updater.js';

export { createBoardUpdater, createLinearClient, resolveApiKey };
export { createKeyStore };
export const APP_URI = `ui://linear-board/${BOARD_VERSION}/app.html`;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HTML_PATH = path.resolve(__dirname, 'app.html');
const boardIcons = [{
  src: `data:image/svg+xml;base64,${readFileSync(new URL('../assets/logo.svg', import.meta.url)).toString('base64')}`,
  mimeType: 'image/svg+xml',
  sizes: ['any'],
}];
const boardAppearance = { title: 'Linear Board', icons: boardIcons };
let cachedHtml: { path: string; mtimeMs: number; text: string } | null = null;

export async function loadAppHtml(htmlPath = process.env.LINEAR_BOARD_HTML ?? DEFAULT_HTML_PATH): Promise<string> {
  const stat = await fs.stat(htmlPath);
  if (!cachedHtml || cachedHtml.path !== htmlPath || cachedHtml.mtimeMs !== stat.mtimeMs) {
    cachedHtml = {
      path: htmlPath,
      mtimeMs: stat.mtimeMs,
      text: await fs.readFile(htmlPath, 'utf-8'),
    };
  }
  return cachedHtml.text;
}

export function formatBoardSummaryText(board: BoardPayload): string {
  if (board.needsAuth) {
    return (
      `Linear Board needs configuration: ${board.authError ?? 'LINEAR_API_KEY is missing.'}\n` +
      'Enter your key in Linear Board Settings.'
    );
  }

  const team = board.teams.find((t) => t.id === board.activeTeamId);
  const header = team
    ? `Linear Board — ${team.name} (${team.key}) · ${board.issues.length} issues`
    : `Linear Board · ${board.issues.length} issues`;

  if (board.issues.length === 0) {
    return `${header}\nNo matching issues.`;
  }

  const lines = board.issues.slice(0, 30).map((issue) => {
    const assignee = issue.assignee
      ? ` @${issue.assignee.displayName || issue.assignee.name}`
      : '';
    return `- [${issue.identifier}] (${issue.state.name} · ${issue.priorityLabel}) ${issue.title}${assignee}`;
  });
  if (board.issues.length > 30) {
    lines.push(`...and ${board.issues.length - 30} more issues.`);
  }
  return `${header}\n${lines.join('\n')}`;
}

export function createBoardServer(
  client?: ReturnType<typeof createLinearClient>,
  htmlLoader: () => Promise<string> = loadAppHtml,
): McpServer {
  const keyStore = createKeyStore();
  let activeKey: string | null | undefined;
  let activeClient: ReturnType<typeof createLinearClient>;
  let keyPair: { publicKey: KeyObject; privateKey: KeyObject } | undefined;

  async function getClient() {
    if (client) return client;
    const key = (await keyStore.read().catch(() => null)) ?? resolveApiKey();
    if (key !== activeKey) {
      activeKey = key;
      activeClient = createLinearClient(() => key);
    }
    return activeClient;
  }

  const server = new McpServer(
    { name: 'linear-board', version: BOARD_VERSION, icons: boardIcons },
    {
      capabilities: {
        tools: {},
        resources: {},
        experimental: {
          'openai/settings': { readTool: 'settings_read', updateTool: 'settings_update' },
        },
      },
    },
  );

  registerAppResource(
    server,
    'Linear Board UI',
    APP_URI,
    {
      description: 'Interactive Linear Kanban issue board for Codex',
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: await htmlLoader(),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    }),
  );

  registerAppTool(
    server,
    'open_board',
    {
      ...boardAppearance,
      description:
        'Open the interactive Linear Kanban issue board in the side panel or full-page view. All arguments are optional.',
      inputSchema: z.object({
        team: z
          .string()
          .optional()
          .describe('Optional Linear team key, name, or ID (e.g. "ENG").'),
        assignee: z
          .string()
          .optional()
          .describe('Pass "me" for your assigned issues, or "all" for everyone.'),
        projectId: z.string().optional().describe('Optional project ID filter.'),
        priority: z
          .number()
          .int()
          .min(0)
          .max(4)
          .optional()
          .describe('Optional priority filter (1 Urgent, 2 High, 3 Medium, 4 Low, 0 None).'),
        query: z.string().optional().describe('Optional keyword search filter.'),
        includeCompleted: z
          .boolean()
          .optional()
          .describe('Include completed and canceled issues (default false).'),
      }),
      _meta: {
        ui: { resourceUri: APP_URI },
        'openai/ui': { entrypoints: [{ type: 'global' }] },
      },
    },
    async (args) => {
      const board = await (await getClient()).fetchBoard(args ?? {});
      return {
        content: [{ type: 'text', text: formatBoardSummaryText(board) }],
        structuredContent: board as unknown as Record<string, unknown>,
      };
    },
  );

  const emptySettings = z.record(z.string(), z.never());
  server.registerTool('settings_read', {
    title: 'Read Linear Board settings',
    annotations: { readOnlyHint: true },
    inputSchema: z.object({}),
    outputSchema: z.object({
      schema: z.object({ type: z.literal('object'), properties: emptySettings }),
      values: emptySettings,
      layout: z.array(z.object({
        kind: z.literal('group'),
        title: z.string(),
        items: z.array(z.object({ kind: z.literal('tool'), tool: z.string() })),
      })),
    }),
  }, async () => ({
    content: [],
    structuredContent: {
      schema: { type: 'object', properties: {} },
      values: {},
      layout: [{ kind: 'group', title: 'Linear connection', items: [{ kind: 'tool', tool: 'open_settings' }] }],
    },
  }));

  server.registerTool('settings_update', {
    title: 'Update Linear Board settings',
    inputSchema: z.object({ set: emptySettings }),
    outputSchema: z.object({ values: emptySettings }),
  }, async () => ({ content: [], structuredContent: { values: {} } }));

  registerAppTool(server, 'open_settings', {
    title: 'Change Linear API Key',
    description: 'Open the private API key entry form.',
    inputSchema: z.object({}),
    _meta: { ui: { resourceUri: APP_URI, visibility: ['app'] } },
  }, async () => ({ content: [], structuredContent: { settings: true } }));

  registerAppTool(server, 'linear_key_setup', {
    title: 'Save encrypted Linear API key',
    description: 'App-only tool for the private key entry form.',
    inputSchema: z.object({ encryptedKey: z.string().length(512).optional() }),
    _meta: { ui: { resourceUri: APP_URI, visibility: ['app'] } },
  }, async ({ encryptedKey }) => {
    if (!encryptedKey) {
      keyPair ??= generateKeyPairSync('rsa', { modulusLength: 3072 });
      return {
        content: [],
        structuredContent: { publicKey: keyPair.publicKey.export({ format: 'jwk' }) },
      };
    }

    const fail = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });
    if (!keyPair) return fail('The key form expired. Try saving again.');
    let key: string;
    try {
      key = privateDecrypt(
        { key: keyPair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
        Buffer.from(encryptedKey, 'base64'),
      ).toString('utf8').trim();
    } catch {
      return fail('The key form expired. Try saving again.');
    }
    if (!/^[!-~]{1,256}$/.test(key)) return fail('Enter a valid Linear Personal API key.');

    try {
      await createLinearClient(() => key).checkConnection();
    } catch (error) {
      return fail(error instanceof LinearAuthError
        ? 'Linear rejected this key. Copy the full Personal API key and try again.'
        : 'Could not verify the key with Linear. Try again in a moment.');
    }

    try {
      await keyStore.save(key);
    } catch {
      return fail('Windows could not save the key. Try again.');
    }
    return { content: [], structuredContent: { saved: true } };
  });

  registerAppTool(
    server,
    'board_fetch',
    {
      title: 'Fetch Board Data',
      description: 'App-only query for filtered/paginated Linear board data.',
      inputSchema: z.object({
        teamId: z.string().optional(),
        projectId: z.string().optional(),
        cycleId: z.string().optional(),
        assigneeId: z.string().nullable().optional(),
        stateId: z.string().optional(),
        labelId: z.string().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        query: z.string().optional(),
        includeCompleted: z.boolean().optional(),
        after: z.string().optional(),
        hideSubIssues: z.boolean().optional(),
        forceRefresh: z.boolean().optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const board = await (await getClient()).fetchBoard(args ?? {});
      return {
        content: [{ type: 'text', text: formatBoardSummaryText(board) }],
        structuredContent: board as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'issue_detail',
    {
      title: 'Fetch Issue Detail',
      description: 'App-only query for full issue description, sub-issues, and comments.',
      inputSchema: z.object({
        issueId: z.string(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async ({ issueId }) => {
      const issue = await (await getClient()).fetchIssueDetail(issueId);
      return {
        content: [{ type: 'text', text: `${issue.identifier}: ${issue.title}` }],
        structuredContent: { issue } as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'issue_update',
    {
      title: 'Update Linear Issue',
      description: 'App-only mutation to update an existing Linear issue.',
      inputSchema: z.object({
        issueId: z.string(),
        title: z.string().optional(),
        description: z.string().optional(),
        stateId: z.string().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        assigneeId: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        cycleId: z.string().nullable().optional(),
        labelIds: z.array(z.string()).optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async ({ issueId, ...patch }) => {
      const issue = await (await getClient()).updateIssue(issueId, patch);
      return {
        content: [{ type: 'text', text: `Updated ${issue.identifier}` }],
        structuredContent: { issue } as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'issue_create',
    {
      title: 'Create Linear Issue',
      description: 'App-only mutation to create a new Linear issue.',
      inputSchema: z.object({
        teamId: z.string(),
        title: z.string().min(1),
        description: z.string().optional(),
        stateId: z.string().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        assigneeId: z.string().optional(),
        projectId: z.string().optional(),
        cycleId: z.string().optional(),
        labelIds: z.array(z.string()).optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const issue = await (await getClient()).createIssue(args);
      return {
        content: [{ type: 'text', text: `Created ${issue.identifier}` }],
        structuredContent: { issue } as Record<string, unknown>,
      };
    },
  );

  const updater = createBoardUpdater({
    host: 'codex',
    currentVersion: BOARD_VERSION,
    moduleDir: __dirname,
  });

  registerAppTool(
    server,
    'comment_create',
    {
      title: 'Add Issue Comment',
      description: 'App-only mutation to post a comment on a Linear issue.',
      inputSchema: z.object({
        issueId: z.string(),
        body: z.string().min(1),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async ({ issueId, body }) => {
      const comment = await (await getClient()).createComment(issueId, body);
      return {
        content: [{ type: 'text', text: `Comment added (${comment.id})` }],
        structuredContent: { comment } as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'update_check',
    {
      title: 'Check Plugin Updates',
      description: 'App-only check for GitHub updates and local Antigravity/Codex sync status.',
      inputSchema: z.object({
        force: z.boolean().optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async ({ force }) => {
      const status = await updater.checkForUpdate({ force });
      const summary = status.hasUpdate
        ? `Update available (${status.behindCount} behind, localOutOfSync=${status.localOutOfSync})`
        : `Up to date (${status.currentVersion})`;
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'update_apply',
    {
      title: 'Apply Plugin Update',
      description: 'App-only action to pull GitHub updates and sync Antigravity & Codex plugins.',
      inputSchema: z.object({}),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async () => {
      const result = await updater.applyUpdate();
      return {
        content: [{ type: 'text', text: result.message }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  return server;
}

function isMainModule(): boolean {
  if (!process.argv[1] || process.env.LINEAR_BOARD_NO_AUTOSTART === '1') {
    return false;
  }
  try {
    const argvPath = realpathSync(process.argv[1]);
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? argvPath.toLowerCase() === selfPath.toLowerCase()
      : argvPath === selfPath;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  serveStdio(() => createBoardServer(), {
    onerror: (err) => {
      console.error('[linear-board] MCP server error:', err);
    },
  });
}
