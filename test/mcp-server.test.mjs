import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createArenaMcpServer, ARENA_MCP_LOCAL_AUTH_HEADER } from '../src/mcp-server.mjs';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return `http://127.0.0.1:${server.address().port}/mcp`;
}

async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolve) => server.close(resolve));
}

function makeClient(url, token) {
  const client = new Client({ name: 'arena-local-mcp-test', version: '1.0.0' }, { versionNegotiation: { mode: 'legacy' } });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { [ARENA_MCP_LOCAL_AUTH_HEADER]: token } },
  });
  return { client, transport };
}

test('Arena MCP server authenticates loopback requests and exposes gated action tools', async () => {
  const token = crypto.randomBytes(32).toString('base64url');
  const tasks = new Map();
  let controlPaused = false;
  const bridge = createArenaMcpServer({
    authToken: token,
    getControlPaused: () => controlPaused,
    getToolAccess: () => ({ gitIntegrationEnabled: false, webToolsEnabled: false, robloxMcpEnabled: false }),
    executeAction: async (action, args) => {
      const task = {
        taskId: crypto.randomUUID(),
        action,
        args,
        status: 'awaiting_approval',
        message: 'Waiting for local approval.',
      };
      tasks.set(task.taskId, task);
      return task;
    },
    getTaskStatus: (taskId) => tasks.get(taskId) || null,
  });
  const url = await listen(bridge.server);

  try {
    const missingAuth = await fetch(url, { headers: { accept: 'text/event-stream' } });
    assert.equal(missingAuth.status, 401);

    const rejectedOrigin = await fetch(url, {
      headers: {
        accept: 'text/event-stream',
        origin: 'https://attacker.example',
        [ARENA_MCP_LOCAL_AUTH_HEADER]: token,
      },
    });
    assert.equal(rejectedOrigin.status, 403);

    const { client, transport } = makeClient(url, token);
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      const names = new Set(tools.map((tool) => tool.name));
      assert.ok(names.has('list_files'));
      assert.ok(names.has('get_task_status'));
      assert.equal(names.has('git_status'), false, 'Git tools are omitted when local Git integration is disabled.');
      assert.equal(names.has('web_search'), false, 'Web tools are omitted when local web integration is disabled.');
      assert.equal(names.has('roblox_tool'), false, 'Roblox tools are omitted while the local integration is disabled.');

      const submitted = await client.callTool({ name: 'write_file', arguments: { path: 'pending.txt', content: 'wait for approval' } });
      const pending = JSON.parse(submitted.content[0].text);
      assert.equal(pending.status, 'awaiting_approval');
      assert.match(pending.message, /get_task_status/);
      assert.match(pending.message, /Do not retry/i);

      const status = await client.callTool({ name: 'get_task_status', arguments: { taskId: pending.taskId } });
      assert.deepEqual(JSON.parse(status.content[0].text), tasks.get(pending.taskId));

      controlPaused = true;
      await assert.rejects(client.callTool({ name: 'list_files', arguments: { path: '.' } }), /423|paused/i);
    } finally {
      await client.close().catch(() => {});
    }
  } finally {
    await closeServer(bridge.server);
  }
});

test('Arena MCP server fails closed when the live pause-state getter is omitted or unreadable', async () => {
  for (const getterOptions of [{}, { getControlPaused: () => { throw new Error('state unavailable'); } }]) {
    const token = crypto.randomBytes(32).toString('base64url');
    const bridge = createArenaMcpServer({
      ...getterOptions,
      authToken: token,
      executeAction: async () => ({ taskId: crypto.randomUUID(), status: 'completed' }),
    });
    const url = await listen(bridge.server);
    try {
      const response = await fetch(url, {
        headers: { accept: 'text/event-stream', [ARENA_MCP_LOCAL_AUTH_HEADER]: token },
      });
      assert.equal(response.status, 423);
      assert.match((await response.json()).error, /paused/i);
    } finally {
      await closeServer(bridge.server);
    }
  }
});
