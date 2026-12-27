import { ZodError } from 'zod';
import { AppError } from '../errors';
import { hasScope, type AuthContext } from '../auth/context';
import { SERVER_NAME, SERVER_TITLE, SERVER_VERSION, TOOL_MAP, mcpToolList, scopeForTool } from './registry';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export const SERVER_INSTRUCTIONS = `Acme Enterprise Mock Suite — a simulated enterprise workspace (mail, Jira, SharePoint, Calendar + Teams, meeting room booking, Slack, Telegram (mock bots + Bot API), Confluence, ServiceNow, Workday, employee device registry and provisioning, Salesforce, Okta, training management, employee competency assessment).

Authentication & permissions:
- Every request must carry an API key: "Authorization: Bearer <api-key>" (or an X-API-Key header). Ask the operator for a key; demo keys are listed in docs/MCP_USAGE.md.
- Each key has an owner (acting user) and scopes like "jira:read", "jira:write", "mail:*" or "*". Only tools allowed by the key's scopes are returned by tools/list; calling any other tool returns isError=true with "Forbidden ... lacks required scope".

Conventions:
- Identity: tools act as the owner of the API key making the request unless you pass mailbox / email / actor / organizer / from / author. Call directory_list_users or directory_find_user to resolve people to email addresses.
- Dates: date-times are ISO 8601 (e.g. "2026-12-24T14:00:00+07:00"); date-only fields use YYYY-MM-DD.
- Discovery: list tools return compact summaries; get/read tools return full bodies. Use search_everything for cross-system lookup and workspace_digest for a one-call daily briefing.
- IDs: email ids, Jira keys (OPS-142), SharePoint item ids, event ids, channel names, page ids, ticket numbers (INC0000001, device provisioning PRV-2026-0001), lead/opportunity ids, course codes (FR-101), class codes, room names, device asset codes (ACME-LT-0001) and assessment ids are stable and returned by list tools.
- Shared employee directory: Slack users, Telegram humans, device holders/tickets, training trainees/trainers, room organizers/attendees and competency assessments all reference the same directory accounts (users). Resolve people with directory_find_user first.
- Conversational chat: Slack supports long-poll polling via chat_get_updates (cursor afterId + waitSeconds), threads, DMs, reactions, edit/delete and read state. Telegram provides mock bots + Bot API-compatible endpoint /api/telegram/bot/<token>/<method> (getMe, getUpdates, sendMessage, editMessageText, deleteMessage, sendChatAction, getChat); use telegram_get_updates with offset and telegram_send_message for agent ↔ human conversations.
- Mutations take effect immediately in the shared database and are visible in the web UI. Prefer drafts or confirmation for destructive tools.
- Errors are returned with isError=true and a human-readable message; fix the arguments and retry.`;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const rpcError = (id: string | number | null, code: number, message: string, data?: unknown): JsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
});

function textResult(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const result: Record<string, unknown> = { content: [{ type: 'text', text: text ?? 'null' }], isError };
  if (!isError && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    result.structuredContent = value;
  }
  return result;
}

export async function callTool(name: string, args: unknown, auth?: AuthContext): Promise<Record<string, unknown>> {
  const tool = TOOL_MAP.get(name);
  if (!tool) throw new AppError(`Unknown tool "${name}"`, 404);
  if (auth) {
    const required = scopeForTool(tool);
    if (!hasScope(auth.scopes, required)) {
      return textResult(`Forbidden: API key "${auth.keyName}" (${auth.prefix}…) lacks required scope "${required}" for tool ${name}.`, true);
    }
  }
  try {
    const parsed = tool.schema.parse(args ?? {});
    const output = await tool.handler(parsed);
    return textResult(output);
  } catch (err) {
    if (err instanceof ZodError) {
      const issues = err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
      return textResult(`Invalid arguments for ${name}: ${issues}`, true);
    }
    if (err instanceof AppError) return textResult(err.message, true);
    console.error(`[mcp] tool ${name} failed`, err);
    return textResult(`Tool ${name} failed: ${err instanceof Error ? err.message : 'unknown error'}`, true);
  }
}

function authInstruction(auth: AuthContext): string {
  return `\n\nCurrent session:\n- Authenticated with API key "${auth.keyName}" (${auth.prefix}…, owner ${auth.ownerEmail}).\n- Granted scopes: ${auth.scopes.join(', ')}. tools/list is filtered to tools permitted by these scopes.`;
}

async function handleSingle(req: JsonRpcRequest, auth?: AuthContext): Promise<JsonRpcResponse | null> {
  if (!req || typeof req !== 'object' || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return rpcError(req?.id ?? null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object with method');
  }
  const isNotification = req.id === undefined;
  const id = req.id ?? null;

  switch (req.method) {
    case 'initialize': {
      const requested = req.params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
          instructions: SERVER_INSTRUCTIONS + (auth ? authInstruction(auth) : ''),
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: mcpToolList(auth?.scopes) } };
    case 'tools/call': {
      const name = req.params?.name;
      if (typeof name !== 'string' || !name) return rpcError(id, -32602, 'Invalid params: "name" is required');
      if (!TOOL_MAP.has(name)) return rpcError(id, -32602, `Unknown tool "${name}"`);
      const args = req.params?.arguments ?? {};
      if (typeof args !== 'object' || Array.isArray(args)) return rpcError(id, -32602, 'Invalid params: "arguments" must be an object');
      const result = await callTool(name, args, auth);
      return { jsonrpc: '2.0', id, result };
    }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'resources/templates/list':
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/roots/list_changed':
      return null;
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${req.method}`);
  }
}

/** Handle a JSON-RPC request, notification, or batch. Returns null when nothing should be sent back (202). */
export async function handleRpc(body: unknown, auth?: AuthContext): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    if (body.length === 0) return rpcError(null, -32600, 'Invalid Request: empty batch');
    const responses = (await Promise.all(body.map((r) => handleSingle(r as JsonRpcRequest, auth)))).filter(Boolean) as JsonRpcResponse[];
    return responses.length ? responses : null;
  }
  return handleSingle(body as JsonRpcRequest, auth);
}
