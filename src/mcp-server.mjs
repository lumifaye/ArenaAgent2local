import crypto from 'node:crypto';
import http from 'node:http';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { z } from 'zod';
import { MAX_UPLOAD_FILE_BYTES } from './workspace.mjs';
import { isRobloxReadOnlyTool } from './roblox-mcp-client.mjs';

export const ARENA_MCP_LOCAL_AUTH_HEADER = 'x-arena-local-key';
const MCP_PATH = '/mcp';
const MAX_MCP_REQUEST_BYTES = Math.ceil(MAX_UPLOAD_FILE_BYTES / 3) * 4 + 128_000;
const EMPTY_INPUT = z.object({}).strict();
const LOCAL_READ_ANNOTATIONS = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
const PUBLIC_READ_ANNOTATIONS = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
const MUTATION_ANNOTATIONS = Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
const COMMON_PERMISSION_COPY = 'Arena Local enforces its local workspace scope, paused-control state, integration toggles, and permission mode. In Ask mode, changes wait for approval in the desktop app; Read only blocks changes; No-Ask runs permitted changes without per-action approval.';

const pathInput = z.string().min(1).max(1_000);
const searchPath = z.string().min(1).max(1_000).optional().default('.');
const toolDefinitions = [
  {
    name: 'list_files', title: 'List workspace files', description: 'List files and folders in the selected remote workspace. File paths remain subject to Arena Local scope and protections.', schema: z.object({ path: searchPath }).strict(), annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'read_file', title: 'Read a workspace file', description: 'Read a protected regular text file in the selected remote workspace. File paths remain subject to Arena Local scope and protections.', schema: z.object({ path: pathInput }).strict(), annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'download_file', title: 'Download a workspace file', description: 'Transfer one protected regular file from the selected remote workspace to ChatGPT as Base64 with a byte count and SHA-256. The decoded file limit is 50 MiB.', schema: z.object({ path: pathInput }).strict(), annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'search_text', title: 'Search workspace text', description: 'Search text files under the selected remote workspace. File paths remain subject to Arena Local scope and protections.', schema: z.object({ query: z.string().min(1).max(300), path: searchPath }).strict(), annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'write_file', title: 'Write a workspace file', description: `Write text to a workspace file (up to 256 KB). ${COMMON_PERMISSION_COPY}`, schema: z.object({ path: pathInput, content: z.string().max(256 * 1024) }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'edit_file', title: 'Edit a workspace file', description: `Apply exact-text edits to a workspace file. ${COMMON_PERMISSION_COPY}`, schema: z.object({
      path: pathInput,
      edits: z.array(z.object({
        find: z.string().min(1).max(256 * 1024),
        replace: z.string().max(256 * 1024),
        replaceAll: z.boolean().optional(),
      }).strict()).min(1).max(100),
    }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'upload_file', title: 'Upload a file to the workspace', description: `Write a Base64-encoded file to a workspace destination. The decoded file limit is 50 MiB. ${COMMON_PERMISSION_COPY}`, schema: z.object({ path: pathInput, contentBase64: z.string().max(Math.ceil(MAX_UPLOAD_FILE_BYTES / 3) * 4) }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'create_folder', title: 'Create a workspace folder', description: `Create one folder in the selected workspace. ${COMMON_PERMISSION_COPY}`, schema: z.object({ path: pathInput }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'copy_file', title: 'Copy a workspace file', description: `Copy one regular file between paths in the selected workspace. ${COMMON_PERMISSION_COPY}`, schema: z.object({ sourcePath: pathInput, destinationPath: pathInput }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'move_file', title: 'Move a workspace file', description: `Move one regular file between paths in the selected workspace. ${COMMON_PERMISSION_COPY}`, schema: z.object({ sourcePath: pathInput, destinationPath: pathInput }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'rename_file', title: 'Rename a workspace file', description: `Rename one regular file in the selected workspace. ${COMMON_PERMISSION_COPY}`, schema: z.object({ sourcePath: pathInput, destinationPath: pathInput }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'run_command', title: 'Run a local command', description: `Run a command as the current OS user. This is not sandboxed. ${COMMON_PERMISSION_COPY}`, schema: z.object({ command: z.string().min(1), cwd: pathInput.optional() }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'list_processes', title: 'List local processes', description: 'List process names and PIDs using the existing Arena Local read-only process tool.', schema: EMPTY_INPUT, annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'git_status', title: 'Inspect Git status', description: 'Read the status of the locally selected Git repository. The local Git integration toggle remains authoritative.', schema: EMPTY_INPUT, annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'git_diff', title: 'Inspect the staged Git diff', description: 'Read the staged diff from the locally selected Git repository. Protected paths remain filtered by Arena Local.', schema: EMPTY_INPUT, annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'git_log', title: 'Inspect recent Git commits', description: 'Read recent commits from the locally selected Git repository. The local Git integration toggle remains authoritative.', schema: z.object({ limit: z.number().int().min(1).max(50).optional() }).strict(), annotations: LOCAL_READ_ANNOTATIONS,
  },
  {
    name: 'git_commit', title: 'Commit staged Git changes', description: `Create a local commit from staged changes; this does not push. The Git integration toggle and staged-diff approval remain authoritative. ${COMMON_PERMISSION_COPY}`, schema: z.object({ message: z.string().min(1).max(500) }).strict(), annotations: MUTATION_ANNOTATIONS,
  },
  {
    name: 'web_search', title: 'Search the public web', description: 'Search the public web using Arena Local’s optional web integration. Results and query leave this computer; the local web-tools toggle remains authoritative.', schema: z.object({ query: z.string().min(1).max(500), maxResults: z.number().int().min(1).max(10).optional() }).strict(), annotations: PUBLIC_READ_ANNOTATIONS,
  },
  {
    name: 'web_scrape', title: 'Read a public HTTPS page', description: 'Fetch text from a public HTTPS page using Arena Local’s optional web integration. The local web-tools toggle and public-URL protections remain authoritative.', schema: z.object({ url: z.string().min(1).max(2_048) }).strict(), annotations: PUBLIC_READ_ANNOTATIONS,
  },
];

function jsonText(value) {
  return JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item);
}

function successResult(value) {
  return { content: [{ type: 'text', text: jsonText(value) }] };
}

function errorResult(message, details = undefined) {
  const text = details === undefined ? message : jsonText({ error: message, ...details });
  return { content: [{ type: 'text', text }], isError: true };
}

function getToolAccess(options) {
  try {
    return options.getToolAccess?.() || {};
  } catch {
    return {};
  }
}

function registerActionTool(server, definition, executeAction) {
  server.registerTool(definition.name, {
    title: definition.title,
    description: definition.description,
    inputSchema: definition.schema,
    annotations: definition.annotations,
  }, async (args, context) => {
    try {
      const task = await executeAction(definition.name, args, { signal: context?.signal });
      return actionTaskResult(definition.name, task);
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Arena Local could not run this action.');
    }
  });
}

function actionTaskResult(action, task, label = action) {
  if (task?.status === 'completed') {
    return successResult({ action, taskId: task.taskId, status: task.status, result: task.result });
  }
  const status = typeof task?.status === 'string' ? task.status : 'error';
  const message = task?.message || task?.error || `Arena Local has not completed ${label}.`;
  if (['preparing', 'awaiting_approval', 'running'].includes(status)) {
    return successResult({ action, taskId: task?.taskId, status, message: `${message} Use get_task_status to check this task. Do not retry the action or bypass local approval.` });
  }
  return errorResult(message, { status, taskId: task?.taskId });
}

function registerRobloxTools(server, options) {
  const access = getToolAccess(options);
  if (access.robloxMcpEnabled !== true) return;
  let state;
  try { state = options.getRobloxMcpState?.() || { status: 'disconnected' }; }
  catch { state = { status: 'error' }; }
  if (state.status !== 'connected') return;

  server.registerTool('list_roblox_studios', {
    title: 'List connected Roblox Studio instances',
    description: `List available Studio instances through the locally connected Roblox Studio MCP server. Studio results may expose project data. ${COMMON_PERMISSION_COPY}`,
    inputSchema: EMPTY_INPUT,
    annotations: PUBLIC_READ_ANNOTATIONS,
  }, async (_args, context) => {
    try {
      const task = await options.executeAction('roblox_tool', { name: 'list_roblox_studios', arguments: {} }, { signal: context?.signal });
      return actionTaskResult('list_roblox_studios', task, 'Roblox Studio discovery');
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Roblox Studio discovery failed.');
    }
  });

  server.registerTool('list_roblox_tools', {
    title: 'List Roblox Studio MCP tools',
    description: 'Refresh and list the local Roblox Studio MCP tool names, descriptions, input schemas, and local read-only/approval classification. This does not call a Studio action.',
    inputSchema: EMPTY_INPUT,
    annotations: LOCAL_READ_ANNOTATIONS,
  }, async (_args, context) => {
    if (context?.signal?.aborted) return errorResult('The MCP request was cancelled.');
    if (options.getRobloxMcpEnabled?.() !== true) return errorResult('Roblox Studio MCP is disabled locally in Arena Local.');
    try {
      const tools = await options.getRobloxTools?.();
      const currentState = options.getRobloxMcpState?.() || { status: 'disconnected' };
      if (currentState.status !== 'connected') return errorResult(currentState.error || 'Roblox Studio MCP is not connected.');
      return successResult({
        status: 'connected',
        tools: (Array.isArray(tools) ? tools : []).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: typeof tool.description === 'string' ? tool.description.slice(0, 10_000) : '',
          inputSchema: tool.inputSchema || { type: 'object', properties: {} },
          permission: isRobloxReadOnlyTool(tool.name) ? 'read-only' : 'local-approval',
        })),
      });
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Could not refresh Roblox Studio MCP tools.');
    }
  });

  server.registerTool('roblox_tool', {
    title: 'Call a Roblox Studio MCP tool',
    description: `Call a tool on the locally connected Roblox Studio MCP server. Studio tools can inspect or change open places, run Luau, and may access local assets or Roblox services. Arena Local checks each tool’s local read-only/approval classification; MCP annotations cannot weaken it. ${COMMON_PERMISSION_COPY}`,
    inputSchema: z.object({
      name: z.string().min(1).max(128),
      arguments: z.record(z.string(), z.unknown()).optional().default({}),
    }).strict(),
    annotations: MUTATION_ANNOTATIONS,
  }, async ({ name, arguments: toolArguments }, context) => {
    try {
      const task = await options.executeAction('roblox_tool', { name, arguments: toolArguments }, { signal: context?.signal });
      return actionTaskResult(`roblox_tool:${name}`, task, `Roblox Studio tool ${name}`);
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Roblox Studio tool call failed.');
    }
  });
}

function createServer(options) {
  const version = typeof options.version === 'string' && options.version ? options.version : '0.0.0';
  const server = new McpServer({ name: 'arena-local', version });
  const access = getToolAccess(options);
  for (const definition of toolDefinitions) {
    if (definition.name.startsWith('git_') && access.gitIntegrationEnabled !== true) continue;
    if (definition.name.startsWith('web_') && access.webToolsEnabled !== true) continue;
    registerActionTool(server, definition, options.executeAction);
  }
  server.registerTool('get_task_status', {
    title: 'Check an Arena Local task',
    description: 'Check a task created by an Arena Local MCP or REST action. Pending changes still require local approval in Ask mode. A cancelled, denied, expired, or running task must not be retried to bypass the local decision.',
    inputSchema: z.object({ taskId: z.string().uuid() }).strict(),
    annotations: LOCAL_READ_ANNOTATIONS,
  }, async ({ taskId }, context) => {
    if (context?.signal?.aborted) return errorResult('The MCP request was cancelled.');
    try {
      const task = options.getTaskStatus?.(taskId);
      return task ? successResult(task) : errorResult('Task not found or expired.');
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'Could not inspect the Arena Local task.');
    }
  });
  registerRobloxTools(server, options);
  return server;
}

function constantTimeEqual(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string') return false;
  const receivedBytes = Buffer.from(received, 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  return receivedBytes.length === expectedBytes.length
    && receivedBytes.length > 0
    && crypto.timingSafeEqual(receivedBytes, expectedBytes);
}

function sendHttpError(response, status, message) {
  const body = JSON.stringify({ error: message });
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

export function createArenaMcpServer({
  executeAction,
  getTaskStatus = () => null,
  getRobloxTools = async () => [],
  getToolAccess = () => ({}),
  getRobloxMcpState = () => ({ status: 'disconnected' }),
  getRobloxMcpEnabled = () => true,
  getControlPaused = () => true,
  authToken = crypto.randomBytes(32).toString('base64url'),
  version = '0.0.0',
  onError = () => {},
} = {}) {
  if (typeof executeAction !== 'function') throw new TypeError('An Arena Local MCP action handler is required.');
  if (typeof authToken !== 'string' || authToken.length < 32) throw new TypeError('A random local MCP authentication token is required.');
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();
  const handler = createMcpHandler(() => createServer({
    executeAction,
    getTaskStatus,
    getRobloxTools,
    getToolAccess,
    getRobloxMcpState,
    getRobloxMcpEnabled,
    version,
  }), {
    legacy: 'stateless',
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
    logger: { debug() {}, warn() {} },
    onerror: (error) => {
      try { onError(error instanceof Error ? error : new Error(String(error))); }
      catch { /* Diagnostics must not break MCP handling. */ }
    },
  });
  const nodeHandler = toNodeHandler(handler, {
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
    onerror: (error) => {
      try { onError(error instanceof Error ? error : new Error(String(error))); }
      catch { /* Diagnostics must not break MCP handling. */ }
    },
  });
  const server = http.createServer((request, response) => {
    let url;
    try { url = new URL(request.url || '/', 'http://127.0.0.1'); }
    catch { return sendHttpError(response, 400, 'Invalid MCP request URL.'); }
    if (!validateHost(request, response)) return;
    if (!validateOrigin(request, response)) return;
    if (url.pathname !== MCP_PATH || url.search) return sendHttpError(response, 404, 'Not found.');
    const receivedToken = request.headers[ARENA_MCP_LOCAL_AUTH_HEADER];
    if (!constantTimeEqual(typeof receivedToken === 'string' ? receivedToken : '', authToken)) {
      return sendHttpError(response, 401, 'Unauthorized.');
    }
    let paused = true;
    try { paused = getControlPaused() !== false; }
    catch { /* Fail closed if desktop state is unavailable. */ }
    if (paused) {
      return sendHttpError(response, 423, 'Remote control is paused on this computer. Resume it locally in Arena Local before using MCP tools.');
    }
    void nodeHandler(request, response).catch((error) => {
      try { onError(error instanceof Error ? error : new Error(String(error))); }
      catch { /* Diagnostics must not break MCP handling. */ }
      if (!response.headersSent) sendHttpError(response, 500, 'Local MCP server error.');
      else response.destroy();
    });
  });
  return { server, authToken };
}
