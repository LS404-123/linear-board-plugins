import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

process.env.LINEAR_BOARD_NO_AUTOSTART = '1';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverBundlePath = path.join(rootDir, 'dist', 'server.mjs');

const { APP_URI, createKeyStore, createLinearClient, resolveApiKey } = await import(
  `file:///${serverBundlePath.replace(/\\/g, '/')}`
);

function createRpcHarness(proc) {
  let buffer = '';
  const pending = new Map();

  proc.on('exit', (code, signal) => {
    for (const [, { reject }] of pending) {
      reject(new Error(`Server process exited early (code=${code}, signal=${signal})`));
    }
    pending.clear();
  });

  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        } else {
          resolve(msg.result);
        }
      }
    }
  });

  let nextId = 1;
  return {
    request(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        proc.stdin.write(
          JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n',
        );
      });
    },
    notify(method, params = {}) {
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
  };
}

test('the Windows key store encrypts keys and reads replacements from outside its own process', {
  skip: process.platform !== 'win32',
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'linear-board-key-test-'));
  const file = path.join(directory, 'api-key.dpapi');
  try {
    const first = createKeyStore(file);
    const second = createKeyStore(file);
    assert.equal(await first.read(), null);
    await first.save('linear-test-first');
    assert.doesNotMatch(await fs.readFile(file, 'utf8'), /linear-test-first/);
    assert.equal(await second.read(), 'linear-test-first');
    await first.save('linear-test-replacement');
    assert.equal(await second.read(), 'linear-test-replacement');
  } finally {
    await fs.rm(file, { force: true });
    await fs.rmdir(directory);
  }
});

test('resolveApiKey rejects empty and unexpanded placeholder strings', () => {
  assert.equal(resolveApiKey(undefined), null);
  assert.equal(resolveApiKey(''), null);
  assert.equal(resolveApiKey('   '), null);
  assert.equal(resolveApiKey('${LINEAR_API_KEY}'), null);
  assert.equal(resolveApiKey(' lin_api_abc123 '), 'lin_api_abc123');
});

test('createLinearClient sorts states, scopes labels, and handles mutations', async () => {
  const calls = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const q = body.query;

    if (q.includes('query Bootstrap')) {
      return new Response(
        JSON.stringify({
          data: {
            viewer: { id: 'u-me', name: 'Sam', displayName: 'sam', email: 's@test.dev' },
            teams: {
              nodes: [
                { id: 't-2', key: 'OPS', name: 'Ops' },
                { id: 't-1', key: 'ENG', name: 'Engineering' },
              ],
            },
          },
        }),
        { status: 200 },
      );
    }

    if (q.includes('query TeamBoard')) {
      return new Response(
        JSON.stringify({
          data: {
            team: {
              states: {
                nodes: [
                  { id: 's-done', name: 'Done', color: '#5e6ad2', type: 'completed', position: 0 },
                  { id: 's-wip', name: 'In Progress', color: '#f2c94c', type: 'started', position: 0 },
                  { id: 's-todo', name: 'Todo', color: '#e2e2e2', type: 'unstarted', position: 1 },
                  { id: 's-back', name: 'Backlog', color: '#bec2c8', type: 'backlog', position: 0 },
                ],
              },
              members: {
                nodes: [{ id: 'u-me', name: 'Sam', displayName: 'sam' }],
              },
              projects: { nodes: [] },
              cycles: { nodes: [] },
            },
            issueLabels: {
              nodes: [
                { id: 'l-global', name: 'Bug', color: '#eb5757', team: null },
                { id: 'l-eng', name: 'API', color: '#5e6ad2', team: { id: 't-1' } },
                { id: 'l-other', name: 'Secret', color: '#000', team: { id: 't-2' } },
              ],
            },
            issues: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: 'i-1',
                  identifier: 'ENG-42',
                  title: 'Build board plugin',
                  priority: 2,
                  priorityLabel: 'High',
                  url: 'https://linear.app/ls404/issue/ENG-42',
                  createdAt: '2026-12-01T00:00:00Z',
                  updatedAt: '2026-12-05T00:00:00Z',
                  state: { id: 's-wip', name: 'In Progress', color: '#f2c94c', type: 'started' },
                  assignee: { id: 'u-me', name: 'Sam', displayName: 'sam' },
                  project: null,
                  cycle: null,
                  parent: { id: 'i-0', identifier: 'ENG-1', title: 'Epic' },
                  children: {
                    nodes: [
                      { id: 'c-1', state: { type: 'completed' } },
                      { id: 'c-2', state: { type: 'started' } },
                    ],
                  },
                  labels: { nodes: [{ id: 'l-eng', name: 'API', color: '#5e6ad2' }] },
                },
              ],
            },
          },
        }),
        { status: 200 },
      );
    }

    if (q.includes('mutation UpdateIssue')) {
      return new Response(
        JSON.stringify({
          data: {
            issueUpdate: {
              success: true,
              issue: {
                id: 'i-1',
                identifier: 'ENG-42',
                title: 'Build board plugin',
                priority: 1,
                priorityLabel: 'Urgent',
                url: 'https://linear.app/ls404/issue/ENG-42',
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-05T01:00:00Z',
                state: { id: 's-todo', name: 'Todo', color: '#e2e2e2', type: 'unstarted' },
                assignee: null,
                project: null,
                cycle: null,
                labels: { nodes: [] },
              },
            },
          },
        }),
        { status: 200 },
      );
    }

    throw new Error(`Unexpected query: ${q}`);
  };

  const client = createLinearClient(() => 'lin_api_test', 'https://example.test/graphql', mockFetch);
  const board = await client.fetchBoard({ team: 'ENG', assignee: 'me' });

  assert.equal(board.activeTeamId, 't-1');
  assert.equal(board.appliedFilters.assigneeId, 'u-me');
  assert.deepEqual(
    board.states.map((s) => s.name),
    ['Backlog', 'Todo', 'In Progress', 'Done'],
  );
  assert.deepEqual(
    board.labels.map((l) => l.name),
    ['API', 'Bug'],
  );
  assert.equal(board.issues[0].identifier, 'ENG-42');
  assert.equal(board.issues[0].parent?.identifier, 'ENG-1');
  assert.deepEqual(board.issues[0].subIssueStats, { total: 2, completed: 1 });

  const updated = await client.updateIssue('i-1', { stateId: 's-todo', priority: 1 });
  assert.equal(updated.state.id, 's-todo');
  assert.equal(updated.priority, 1);
  assert.equal(calls.length, 3);

  // Second fetchBoard with warm metadata cache should execute only 1 IssuesOnly GraphQL call
  calls.length = 0;
  const mockIssuesOnlyFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.query.includes('query IssuesOnly')) {
      return new Response(
        JSON.stringify({
          data: {
            issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        }),
        { status: 200 },
      );
    }
    throw new Error(`Expected IssuesOnly cached query, got: ${body.query}`);
  };
  const cachedClient = createLinearClient(
    () => 'lin_api_test',
    'https://example.test/graphql',
    async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.query.includes('query IssuesOnly')) {
        return mockIssuesOnlyFetch(url, init);
      }
      return mockFetch(url, init);
    },
  );
  await cachedClient.fetchBoard({ team: 'ENG' });
  assert.equal(calls.at(-1).variables.filter.project, undefined);
  const beforeSecond = calls.length;
  const filtered = await cachedClient.fetchBoard({
    team: 'ENG', projectId: 'project-1', stateId: 's-todo', labelId: 'label-1',
    assigneeId: null, priority: 0, cycleId: 'cycle-1', hideSubIssues: true, after: 'cursor-2',
  });
  assert.equal(calls.length - beforeSecond, 1);
  assert.equal(calls.at(-1).variables.after, 'cursor-2');
  assert.deepEqual(calls.at(-1).variables.filter, {
    team: { id: { eq: board.activeTeamId } },
    state: { id: { eq: 's-todo' }, type: { nin: ['completed', 'canceled'] } },
    assignee: { null: true },
    labels: { some: { id: { eq: 'label-1' } } },
    project: { id: { eq: 'project-1' } },
    cycle: { id: { eq: 'cycle-1' } },
    priority: { eq: 0 },
    parent: { null: true },
  });
  assert.equal(filtered.appliedFilters.assigneeId, null);
  assert.equal(filtered.appliedFilters.labelId, 'label-1');
  assert.equal(filtered.appliedFilters.stateId, 's-todo');
  assert.equal(filtered.appliedFilters.hideSubIssues, true);

  await cachedClient.fetchBoard({ team: 'ENG', hideSubIssues: false });
  assert.equal(calls.at(-1).variables.filter.parent, undefined);
});

test('createLinearClient returns needsAuth when API returns 401', async () => {
  const client = createLinearClient(
    () => 'lin_api_bad',
    'https://example.test/graphql',
    async () => new Response('Unauthorized', { status: 401 }),
  );
  const board = await client.fetchBoard({});
  assert.equal(board.needsAuth, true);
  assert.match(board.authError ?? '', /401/);
});

test('stdio MCP server exposes MCP App entrypoints, UI resource, and auth fallback', async () => {
  const proc = spawn(process.execPath, [serverBundlePath], {
    cwd: rootDir,
    env: {
      ...process.env,
      LINEAR_BOARD_NO_AUTOSTART: '0',
      LINEAR_API_KEY: '${LINEAR_API_KEY}',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const stderr = [];
  proc.stderr.on('data', (d) => stderr.push(d.toString('utf8')));

  try {
    const rpc = createRpcHarness(proc);
    const init = await rpc.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/html;profile=mcp-app'],
          },
        },
      },
      clientInfo: { name: 'test-host', version: '1.0.0' },
    });

    assert.ok(init.capabilities.tools);
    assert.ok(init.capabilities.resources);
    assert.deepEqual(init.capabilities.experimental?.['openai/settings'], {
      readTool: 'settings_read',
      updateTool: 'settings_update',
    });
    rpc.notify('notifications/initialized');

    const { tools } = await rpc.request('tools/list');
    const openBoard = tools.find((t) => t.name === 'open_board');
    assert.ok(openBoard);
    assert.equal(openBoard._meta?.ui?.resourceUri, APP_URI);
    assert.equal(openBoard._meta?.['ui/resourceUri'], APP_URI);
    const logo = await fs.readFile(path.join(rootDir, 'assets', 'logo.svg'));
    assert.equal(openBoard.icons?.[0]?.src, `data:image/svg+xml;base64,${logo.toString('base64')}`);
    assert.deepEqual(
      openBoard._meta?.['openai/ui']?.entrypoints,
      [{ type: 'global' }],
    );
    assert.equal(
      tools.some((tool) => tool._meta?.['openai/ui']?.entrypoints?.some(({ type }) => type === 'thread')),
      false,
    );

    for (const appTool of ['board_fetch', 'issue_detail', 'issue_update', 'issue_create', 'comment_create', 'open_settings', 'linear_key_setup']) {
      const t = tools.find((item) => item.name === appTool);
      assert.ok(t, `Missing tool ${appTool}`);
      assert.deepEqual(t._meta?.ui?.visibility, ['app']);
    }

    const boardFetch = tools.find((tool) => tool.name === 'board_fetch');
    assert.equal(boardFetch.inputSchema.properties.hideSubIssues?.type, 'boolean');

    const { resources } = await rpc.request('resources/list');
    const uiRes = resources.find((r) => r.uri === APP_URI);
    assert.ok(uiRes);
    assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await rpc.request('resources/read', { uri: APP_URI });
    const html = readRes.contents?.[0]?.text ?? '';
    assert.ok(html.includes('<div id="root"></div>'));
    assert.match(html, /Change Linear API key/);
    assert.doesNotMatch(html, /Work in Chat|Agent Handoff/);
    assert.ok(Buffer.byteLength(html, 'utf8') < 10 * 1024 * 1024);

    const callRes = await rpc.request('tools/call', { name: 'open_board', arguments: {} });
    assert.equal(callRes.isError, undefined);
    assert.equal(callRes.structuredContent?.needsAuth, true);
    assert.match(callRes.content?.[0]?.text ?? '', /Linear Board Settings/);

    const settings = await rpc.request('tools/call', { name: 'settings_read', arguments: {} });
    assert.deepEqual(settings.structuredContent?.values, {});
    assert.equal(settings.structuredContent?.layout[0].items[0].tool, 'open_settings');
    const form = await rpc.request('tools/call', { name: 'open_settings', arguments: {} });
    assert.deepEqual(form.structuredContent, { settings: true });

    const setup = await rpc.request('tools/call', { name: 'linear_key_setup', arguments: {} });
    const key = await webcrypto.subtle.importKey(
      'jwk', setup.structuredContent.publicKey, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
    );
    const invalidKey = 'dummy key with spaces';
    const sealed = await webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(invalidKey));
    const invalid = await rpc.request('tools/call', {
      name: 'linear_key_setup',
      arguments: { encryptedKey: Buffer.from(sealed).toString('base64') },
    });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /Enter a valid/);
    assert.ok(!JSON.stringify(invalid).includes(invalidKey));
  } finally {
    proc.kill();
    assert.equal(stderr.join(''), '');
  }
});
