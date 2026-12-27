#!/usr/bin/env node
/**
 * End-to-end smoke test for the Acme Enterprise Mock Suite.
 * Exercises the MCP endpoint (all 18 tool groups, mutations included), the REST API,
 * every UI route and the stdio bridge against a running server.
 *
 * Usage:  npm run smoke            (server must be running on http://localhost:3050)
 *         MOCK_BASE_URL=http://host:port npm run smoke
 *
 * Mutations create a few records (a smoke channel, a resolved ticket, etc.).
 * Run `npm run db:reset` afterwards to restore the pristine seed data.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.MOCK_BASE_URL || 'http://localhost:3050').replace(/\/$/, '');
const MCP = `${BASE}/api/mcp`;
const TS = Date.now().toString(36);
let rpcId = 0;
const results = [];

function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail: cond ? '' : String(detail).slice(0, 300) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : ` — ${String(detail).slice(0, 300)}`}`);
}

const FULL_KEY = 'acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy';
const READONLY_KEY = 'acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu';
const SALES_KEY = 'acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs';
const REVOKED_KEY = 'acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy';
const EXPIRED_KEY = 'acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy';
let currentKey = FULL_KEY;

async function rpcRaw(body, headers = {}, key = currentKey) {
  const auth = key ? { Authorization: `Bearer ${key}` } : {};
  const res = await fetch(MCP, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...auth, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, text, headers: res.headers };
}

async function rpc(method, params) {
  const res = await rpcRaw({ jsonrpc: '2.0', id: ++rpcId, method, params });
  if (res.status !== 200) throw new Error(`RPC ${method} → HTTP ${res.status}: ${res.text.slice(0, 200)}`);
  return res.json;
}

/** Number of tools visible to the full-access key (used to sanity-check filtered lists). */
async function toolsTotal() {
  const res = await rpcRaw({ jsonrpc: '2.0', id: 'count', method: 'tools/list' }, {}, FULL_KEY);
  return res.json?.result?.tools?.length || 0;
}

async function tool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  if (r.error) return { isError: true, text: r.error.message, data: null };
  const result = r.result || {};
  const text = result.content?.[0]?.text ?? '';
  let parsed = result.structuredContent ?? null;
  if (parsed == null) { try { parsed = JSON.parse(text); } catch { parsed = text; } }
  return { isError: Boolean(result.isError), text, data: parsed };
}

async function http(method, p, body, opts = {}) {
  const key = opts.key === undefined ? currentKey : opts.key;
  const headers = { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(opts.headers || {}) };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

function nextWeekday(from, minOffsetDays, weekday = 1) {
  const d = new Date(from.getTime() + minOffsetDays * 864e5);
  while (d.getDay() !== weekday) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main() {
  console.log(`\n▶ Acme Enterprise Mock Suite smoke test against ${BASE}\n`);

  // ── Authentication & scopes ─────────────────────────────────
  console.log('Authentication & scopes');
  const noKeyMcp = await rpcRaw({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, null);
  check('MCP without API key → 401 + WWW-Authenticate', noKeyMcp.status === 401 && /Bearer/.test(noKeyMcp.headers.get('www-authenticate') || '') && noKeyMcp.json?.code === 'unauthorized', `status ${noKeyMcp.status}`);
  const badKey = await rpcRaw({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, 'acme_live_not_a_real_key_1234567890');
  check('MCP with invalid key → 401 invalid_key', badKey.status === 401 && badKey.json?.code === 'invalid_key');
  const revokedMcp = await rpcRaw({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, REVOKED_KEY);
  check('MCP with revoked key → 401 key_revoked', revokedMcp.status === 401 && revokedMcp.json?.code === 'key_revoked');
  const expiredMcp = await rpcRaw({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, EXPIRED_KEY);
  check('MCP with expired key → 401 key_expired', expiredMcp.status === 401 && expiredMcp.json?.code === 'key_expired');
  const me = await http('GET', '/api/auth/me');
  check('GET /api/auth/me describes key + owner + scopes', me.status === 200 && me.json?.key?.prefix === FULL_KEY.slice(0, 16) && me.json?.owner?.email === 'alex.chen@acme.com' && me.json?.scopes?.includes('*'));
  const meNo = await http('GET', '/api/auth/me', undefined, { key: null });
  check('GET /api/auth/me without key → 401', meNo.status === 401);
  const restNo = await http('GET', '/api/jira/projects', undefined, { key: null });
  check('REST without API key → 401', restNo.status === 401 && /missing API key/i.test(restNo.json?.error || ''));
  const restRo = await http('GET', '/api/jira/projects', undefined, { key: READONLY_KEY });
  check('REST GET with read-only key → 200', restRo.status === 200 && Array.isArray(restRo.json));
  const restRoWrite = await http('POST', '/api/jira/issues', { project: 'OPS', summary: 'should be forbidden' }, { key: READONLY_KEY });
  check('REST POST with read-only key → 403 insufficient_scope', restRoWrite.status === 403 && restRoWrite.json?.code === 'insufficient_scope' && restRoWrite.json?.requiredScope === 'jira:write');
  const xKey = await http('GET', '/api/mail/folders', undefined, { key: null, headers: { 'X-API-Key': FULL_KEY } });
  check('X-API-Key header accepted as an alternative', xKey.status === 200 && Array.isArray(xKey.json));
  const cookieAuth = await http('GET', '/api/mail/folders', undefined, { key: null, headers: { Cookie: `acme_api_key=${FULL_KEY}` } });
  check('Browser cookie acme_api_key accepted (downloads/navigation)', cookieAuth.status === 200 && Array.isArray(cookieAuth.json));
  const badCookie = await http('GET', '/api/mail/folders', undefined, { key: null, headers: { Cookie: `acme_api_key=${REVOKED_KEY}` } });
  check('Revoked key in cookie → 401', badCookie.status === 401);
  // read-only key through MCP
  currentKey = READONLY_KEY;
  const roList = await rpc('tools/list');
  const roTools = roList.result?.tools || [];
  check('read-only key: tools/list filtered to read-only tools', roTools.length === 96 && roTools.every((t) => t.annotations.readOnlyHint === true) && !roTools.some((t) => t.name === 'mail_send_email'), `got ${roTools.length}`);
  const roRead = await tool('mail_list_messages', { folder: 'inbox', limit: 1 });
  check('read-only key: read tool allowed', roRead.isError === false);
  const roWrite = await tool('mail_send_email', { to: ['priya.sharma@acme.com'], subject: 'x', body: 'x' });
  check('read-only key: write tool → isError Forbidden (mail:write)', roWrite.isError === true && /lacks required scope "mail:write"/.test(roWrite.text), roWrite.text);
  const roInit = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  check('initialize instructions include key name, owner and granted scopes', /Read-only analyst/.test(roInit.result.instructions) && /priya\.sharma@acme\.com/.test(roInit.result.instructions) && /Granted scopes:/.test(roInit.result.instructions));
  const roMe = await http('GET', '/api/auth/me');
  check('read-only key: owner is Priya and becomes the default actor', roMe.json?.owner?.email === 'priya.sharma@acme.com' && roMe.json?.scopes?.length === 18);
  const roDigest = await tool('workspace_digest', {});
  check('read-only key: default actor for tools = key owner (Priya)', roDigest.isError === false && roDigest.data?.user?.email === 'priya.sharma@acme.com', roDigest.text?.slice(0, 140));
  const roMail = await tool('mail_list_folders', {});
  check('read-only key: mailbox defaults to key owner (Priya)', roMail.isError === false && Array.isArray(roMail.data));
  const roTraining = await tool('training_summary', {});
  check('read-only key: training:read scope allows training tools', roTraining.isError === false && roTraining.data?.courses?.total === 8, roTraining.text?.slice(0, 140));
  const roRooms = await tool('rooms_list', {});
  check('read-only key: rooms:read scope allows room tools', roRooms.isError === false && Array.isArray(roRooms.data) && roRooms.data.length === 9);
  const roComp = await tool('competency_summary', {});
  check('read-only key: competency:read scope allows competency tools', roComp.isError === false && roComp.data?.competencies?.total === 13);
  const roTrainingWrite = await tool('training_create_course', { code: 'RO-999', title: 'should be forbidden' });
  check('read-only key: training write tool → isError Forbidden (training:write)', roTrainingWrite.isError === true && /training:write/.test(roTrainingWrite.text), roTrainingWrite.text);
  const roDevices = await tool('devices_summary', {});
  check('read-only key: devices:read scope allows device tools', roDevices.isError === false && roDevices.data?.assets?.total === 63 && roDevices.data?.tickets?.active === 5, roDevices.text?.slice(0, 180));
  const roDevicesWrite = await tool('devices_create_ticket', { employeeEmail: 'james.wilson@acme.com', items: [{ deviceType: 'laptop', quantity: 1 }] });
  check('read-only key: devices write tool → isError Forbidden (devices:write)', roDevicesWrite.isError === true && /devices:write/.test(roDevicesWrite.text), roDevicesWrite.text);
  const roTelegram = await tool('telegram_summary', {});
  check('read-only key: telegram:read scope allows telegram tools', roTelegram.isError === false && roTelegram.data?.bots?.total === 3 && roTelegram.data?.chats?.total === 4 && roTelegram.data?.updates?.pending === 5, roTelegram.text?.slice(0, 200));
  const roTelegramWrite = await tool('telegram_send_message', { bot: 'acme_helpdesk_bot', chatId: 700000101, text: 'should be forbidden' });
  check('read-only key: telegram write tool → isError Forbidden (telegram:write)', roTelegramWrite.isError === true && /telegram:write/.test(roTelegramWrite.text), roTelegramWrite.text);
  const roSlackUpdates = await tool('chat_get_updates', { channel: 'general', email: 'alex.chen@acme.com', afterId: 0, limit: 1 });
  check('read-only key: Slack conversation polling tool allowed', roSlackUpdates.isError === false && Array.isArray(roSlackUpdates.data?.messages), roSlackUpdates.text?.slice(0, 140));
  const roKeys = await http('GET', '/api/keys');
  check('read-only key cannot manage API keys → 403 admin', roKeys.status === 403 && roKeys.json?.requiredScope === 'admin');
  // sales assistant key
  currentKey = SALES_KEY;
  const salesList = await rpc('tools/list');
  const salesNames = (salesList.result?.tools || []).map((t) => t.name);
  check('sales key: CRM/mail/calendar tools visible, Jira/Okta hidden', salesNames.includes('crm_update_opportunity') && salesNames.includes('mail_send_email') && salesNames.includes('calendar_create_event') && !salesNames.some((n) => n.startsWith('jira_')) && !salesNames.some((n) => n.startsWith('identity_')));
  const totalToolCount = await toolsTotal();
  check('sales key: tool count reflects scopes', salesNames.length > 40 && salesNames.length < totalToolCount, `got ${salesNames.length} of ${totalToolCount}`);
  const salesSpRead = await tool('sharepoint_list_sites', {});
  check('sales key: sharepoint:read allows listing sites', salesSpRead.isError === false);
  const salesSpWrite = await tool('sharepoint_upload_file', { site: 'engineering', name: 'x.txt', content: 'x' });
  check('sales key: sharepoint:read only → upload Forbidden (sharepoint:write)', salesSpWrite.isError === true && /sharepoint:write/.test(salesSpWrite.text), salesSpWrite.text);
  const salesCrm = await tool('crm_pipeline_summary', {});
  check('sales key: CRM read allowed', salesCrm.isError === false);
  currentKey = FULL_KEY;

  // ── Protocol ────────────────────────────────────────────────
  console.log('MCP protocol');
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1.0.0' } });
  check('initialize returns serverInfo + instructions', init.result?.serverInfo?.name === 'acme-enterprise-mock' && typeof init.result?.instructions === 'string');
  check('initialize negotiates protocolVersion', init.result?.protocolVersion === '2025-06-18');
  const initOld = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  check('initialize echoes supported older protocol version', initOld.result?.protocolVersion === '2024-11-05');
  const notif = await rpcRaw({ jsonrpc: '2.0', method: 'notifications/initialized' });
  check('notifications/initialized → 202 with empty body', notif.status === 202 && !notif.text);
  const ping = await rpc('ping');
  check('ping returns {}', ping.result && Object.keys(ping.result).length === 0);
  const list = await rpc('tools/list');
  const tools = list.result?.tools || [];
  check('tools/list returns >= 204 tools', tools.length >= 204, `got ${tools.length}`);
  check('every tool has name, description and object inputSchema', tools.every((t) => t.name && t.description && t.inputSchema?.type === 'object'));
  check('tool names are unique', new Set(tools.map((t) => t.name)).size === tools.length);
  const names = new Set(tools.map((t) => t.name));
  for (const required of ['mail_send_email', 'jira_create_issue', 'sharepoint_upload_file', 'calendar_create_event', 'teams_send_meeting_chat', 'chat_post_message', 'docs_create_page', 'itsm_create_ticket', 'people_submit_time_off', 'crm_update_opportunity', 'identity_assign_app', 'workspace_digest', 'search_everything']) {
    check(`tool present: ${required}`, names.has(required));
  }
  const getMcp = await fetch(MCP);
  check('GET /api/mcp → 405 (no SSE stream)', getMcp.status === 405);
  const unknown = await rpc('tools/call', { name: 'does_not_exist', arguments: {} });
  check('unknown tool → JSON-RPC -32602', unknown.error?.code === -32602);
  const badArgs = await tool('mail_get_message', { id: 'not-a-number' });
  check('invalid tool arguments → isError result', badArgs.isError === true);
  const batch = await rpcRaw([{ jsonrpc: '2.0', id: 'b1', method: 'ping' }, { jsonrpc: '2.0', id: 'b2', method: 'tools/list' }]);
  check('JSON-RPC batch supported', Array.isArray(batch.json) && batch.json.length === 2);
  const parseErr = await rpcRaw('{not json');
  check('invalid JSON → -32700 parse error', parseErr.status === 400 && parseErr.json?.error?.code === -32700);
  const unknownMethod = await rpc('resources/does_not_exist');
  check('unknown method → -32601', unknownMethod.error?.code === -32601);

  // ── Directory / Workspace ───────────────────────────────────
  console.log('\nDirectory & workspace');
  const users = await tool('directory_list_users', { limit: 50 });
  check('directory_list_users returns seeded employees', !users.isError && users.data.length >= 15, users.text);
  const priya = await tool('directory_find_user', { query: 'priya' });
  check('directory_find_user resolves "priya"', priya.data?.email === 'priya.sharma@acme.com');
  const digest = await tool('workspace_digest', {});
  check('workspace_digest returns summary + sections', digest.data?.summary && Array.isArray(digest.data?.unreadEmails) && Array.isArray(digest.data?.upcomingMeetings));
  const search = await tool('search_everything', { query: 'migration' });
  check('search_everything returns cross-system results', search.data?.total > 0 && Array.isArray(search.data?.results?.jira));

  // ── Mail ────────────────────────────────────────────────────
  console.log('\nMail');
  const folders = await tool('mail_list_folders', {});
  check('mail_list_folders returns 6 folders', folders.data?.length === 6);
  const unread = await tool('mail_list_messages', { folder: 'inbox', unread: true });
  check('mail_list_messages unread filter works', unread.data?.messages?.every((m) => !m.isRead));
  const mailSubject = `[smoke ${TS}] Cutover checklist confirmation`;
  const sent = await tool('mail_send_email', { from: 'alex.chen@acme.com', to: ['priya.sharma@acme.com'], cc: ['marcus.johnson@acme.com'], subject: mailSubject, body: 'Please confirm the checklist.\n\nThanks,\nAlex', importance: 'high', attachments: [{ name: 'checklist.md', size: 120 }] });
  check('mail_send_email delivers to To and Cc', !sent.isError && sent.data.deliveredTo?.includes('priya.sharma@acme.com') && sent.data.deliveredTo?.includes('marcus.johnson@acme.com'), sent.text);
  const priyaInbox = await tool('mail_list_messages', { mailbox: 'priya.sharma@acme.com', folder: 'inbox', q: `smoke ${TS}` });
  const received = priyaInbox.data?.messages?.find((m) => m.subject === mailSubject);
  check('sent email appears in recipient inbox (unread)', received && received.isRead === false && received.hasAttachments === true);
  const opened = await tool('mail_get_message', { id: received.id, mailbox: 'priya.sharma@acme.com' });
  check('mail_get_message returns full body + thread', opened.data?.body?.includes('confirm the checklist') && opened.data?.thread?.length === 1);
  const reply = await tool('mail_reply_email', { id: received.id, mailbox: 'priya.sharma@acme.com', body: 'Confirmed — all green.', replyAll: true });
  check('mail_reply_email sends to sender and cc', !reply.isError && reply.data.deliveredTo?.includes('alex.chen@acme.com') && reply.data.deliveredTo?.includes('marcus.johnson@acme.com'), reply.text);
  const alexSent = await tool('mail_list_messages', { mailbox: 'alex.chen@acme.com', folder: 'inbox', q: `smoke ${TS}` });
  check('reply lands in original sender inbox', alexSent.data?.messages?.some((m) => m.subject.startsWith('Re: ') && m.threadId === reply.data.threadId));
  const flagged = await tool('mail_set_message_flags', { id: received.id, mailbox: 'priya.sharma@acme.com', isRead: true, isStarred: true });
  check('mail_set_message_flags updates read/starred', flagged.data?.isRead === true && flagged.data?.isStarred === true);
  const moved = await tool('mail_move_message', { id: received.id, mailbox: 'priya.sharma@acme.com', folder: 'archive' });
  check('mail_move_message moves to archive', moved.data?.folder === 'archive');
  const deleted = await tool('mail_delete_message', { id: received.id, mailbox: 'priya.sharma@acme.com' });
  check('mail_delete_message moves to trash', deleted.data?.movedTo === 'trash');
  const purged = await tool('mail_delete_message', { id: received.id, mailbox: 'priya.sharma@acme.com' });
  check('deleting from trash is permanent', purged.data?.permanent === true);
  const draft = await tool('mail_save_draft', { mailbox: 'alex.chen@acme.com', to: ['tom.becker@acme.com'], subject: `[smoke ${TS}] Draft`, body: 'Draft body' });
  check('mail_save_draft creates a draft', draft.data?.draft?.folder === 'drafts');
  const draftSent = await tool('mail_send_draft', { id: draft.data.draft.id, mailbox: 'alex.chen@acme.com' });
  check('mail_send_draft delivers and removes draft', draftSent.data?.deliveredTo?.includes('tom.becker@acme.com'), draftSent.text);

  // ── Jira ────────────────────────────────────────────────────
  console.log('\nJira');
  const projects = await tool('jira_list_projects', {});
  check('jira_list_projects returns 4 projects', projects.data?.length === 4);
  const ops = await tool('jira_get_project', { key: 'OPS' });
  check('jira_get_project returns sprints + counts', ops.data?.sprints?.length >= 2 && ops.data?.statusCounts);
  const created = await tool('jira_create_issue', { project: 'OPS', summary: `[smoke ${TS}] Verify alert routing`, description: 'Smoke test issue', issueType: 'Task', priority: 'Low', assigneeEmail: 'diego.morales@acme.com', labels: ['smoke', 'observability'], storyPoints: 2, dueDate: '2027-01-15' });
  const jKey = created.data?.key;
  check('jira_create_issue generates key and sets fields', /^OPS-\d+$/.test(jKey || '') && created.data?.assigneeEmail === 'diego.morales@acme.com' && created.data?.labels?.includes('smoke'), created.text);
  const updated = await tool('jira_update_issue', { key: jKey, priority: 'High', summary: `[smoke ${TS}] Verify alert routing (updated)` });
  check('jira_update_issue updates fields and logs history', updated.data?.priority === 'High' && updated.data?.history?.length >= 2);
  const badTransition = await tool('jira_transition_issue', { key: jKey, status: 'In Review' });
  check('invalid workflow transition is rejected', badTransition.isError === true);
  const t1 = await tool('jira_transition_issue', { key: jKey, status: 'In Progress' });
  check('valid transition To Do → In Progress', t1.data?.status === 'In Progress');
  const comment = await tool('jira_add_comment', { key: jKey, body: 'Alert rule added to staging.' });
  check('jira_add_comment adds comment', comment.data?.issueKey === jKey);
  const detail = await tool('jira_get_issue', { key: jKey });
  check('jira_get_issue includes comment and history', detail.data?.comments?.length === 1 && detail.data?.history?.length >= 3);
  const searchJira = await tool('jira_search_issues', { project: 'OPS', assignee: 'diego.morales@acme.com', q: `smoke ${TS}` });
  check('jira_search_issues finds new issue by filters', searchJira.data?.total === 1);
  const delIssue = await tool('jira_delete_issue', { key: jKey });
  check('jira_delete_issue removes issue', delIssue.data?.deleted === true);

  // ── SharePoint ──────────────────────────────────────────────
  console.log('\nSharePoint');
  const sites = await tool('sharepoint_list_sites', {});
  check('sharepoint_list_sites returns 4 sites', sites.data?.length === 4);
  const items = await tool('sharepoint_list_items', { site: 'engineering' });
  check('sharepoint_list_items lists root folders', items.data?.items?.some((i) => i.name === 'Runbooks' && i.kind === 'folder'));
  const runbook = await tool('sharepoint_read_file', { site: 'engineering', path: '/Runbooks/cutover-runbook.md' });
  check('sharepoint_read_file reads by site + path', runbook.data?.content?.includes('Cutover Runbook') && runbook.data?.version === 2);
  const folder = await tool('sharepoint_create_folder', { site: 'engineering', path: '/Runbooks', name: `smoke-${TS}`, description: 'Smoke test folder' });
  check('sharepoint_create_folder creates folder', folder.data?.kind === 'folder' && folder.data?.path?.endsWith(`/Runbooks/smoke-${TS}`), folder.text);
  const up1 = await tool('sharepoint_upload_file', { site: 'engineering', parentId: folder.data.id, name: 'smoke-notes.md', content: '# Smoke notes\n\nVersion one.', description: 'Smoke test file', tags: ['smoke'], actor: 'alex.chen@acme.com' });
  const fileId = up1.data?.id;
  check('sharepoint_upload_file creates file v1', up1.data?.created === true && up1.data?.version === 1, up1.text);
  const up2 = await tool('sharepoint_upload_file', { site: 'engineering', parentId: folder.data.id, name: 'smoke-notes.md', content: '# Smoke notes\n\nVersion two.', comment: 'Second version' });
  check('re-uploading same name creates v2', up2.data?.created === false && up2.data?.version === 2);
  const upd = await tool('sharepoint_update_file', { itemId: fileId, content: '# Smoke notes\n\nVersion three.', comment: 'Third version' });
  check('sharepoint_update_file creates v3', upd.data?.version === 3);
  const versions = await tool('sharepoint_list_versions', { itemId: fileId });
  check('sharepoint_list_versions returns 3 versions', versions.data?.length === 3);
  const v1 = await tool('sharepoint_get_version', { itemId: fileId, version: 1 });
  check('sharepoint_get_version returns original content', v1.data?.content?.includes('Version one'));
  const restored = await tool('sharepoint_restore_version', { itemId: fileId, version: 1 });
  check('sharepoint_restore_version creates v4 with old content', restored.data?.version === 4);
  const readBack = await tool('sharepoint_read_file', { itemId: fileId });
  check('restored content matches v1', readBack.data?.content?.includes('Version one') && readBack.data?.version === 4);
  const shared = await tool('sharepoint_share_item', { itemId: fileId, email: 'priya.sharma@acme.com', role: 'edit', actor: 'alex.chen@acme.com' });
  check('sharepoint_share_item grants access', shared.data?.role === 'edit');
  const shares = await tool('sharepoint_list_shares', { itemId: fileId });
  check('sharepoint_list_shares lists share', shares.data?.some((s) => s.email === 'priya.sharma@acme.com'));
  const unshared = await tool('sharepoint_remove_share', { itemId: fileId, email: 'priya.sharma@acme.com' });
  check('sharepoint_remove_share revokes access', unshared.data?.removed === true);
  const found = await tool('sharepoint_search_files', { query: 'smoke-notes.md', site: 'engineering' });
  check('sharepoint_search_files finds smoke content', found.data?.files?.length >= 1);
  const delFile = await tool('sharepoint_delete_item', { itemId: fileId, permanent: true });
  check('sharepoint_delete_item (permanent) deletes file', delFile.data?.deleted === true);
  const delFolder = await tool('sharepoint_delete_item', { itemId: folder.data.id, permanent: true });
  check('sharepoint_delete_item deletes test folder', delFolder.data?.deleted === true);

  // ── Calendar / Teams ────────────────────────────────────────
  console.log('\nCalendar & Teams');
  const events = await tool('calendar_list_events', {});
  check('calendar_list_events returns seeded events', events.data?.length >= 5);
  const startAt = new Date(Date.now() + 3 * 864e5); startAt.setMinutes(0, 0, 0);
  const endAt = new Date(startAt.getTime() + 45 * 60000);
  const evt = await tool('calendar_create_event', { organizer: 'alex.chen@acme.com', title: `[smoke ${TS}] Teams sync`, description: 'Smoke meeting', startAt: startAt.toISOString(), endAt: endAt.toISOString(), attendees: ['priya.sharma@acme.com', 'marcus.johnson@acme.com'], onlineMeeting: true });
  const evtId = evt.data?.id;
  check('calendar_create_event creates Teams meeting with join URL', evt.data?.isOnline === true && /\/teams\/m-/.test(evt.data?.joinUrl || '') && evt.data?.attendees?.length === 3, evt.text);
  check('attendees start with needsAction', evt.data?.attendees?.filter((a) => a.role !== 'organizer').every((a) => a.response === 'needsAction'));
  const invs = await tool('calendar_list_invitations', { email: 'priya.sharma@acme.com', pendingOnly: true });
  check('invitation appears for attendee (pending)', invs.data?.some((i) => i.id === evtId));
  const rsvp = await tool('calendar_respond_invite', { eventId: evtId, email: 'priya.sharma@acme.com', response: 'accepted' });
  check('calendar_respond_invite records RSVP', rsvp.data?.response === 'accepted');
  const chatPost = await tool('teams_send_meeting_chat', { eventId: evtId, author: 'priya.sharma@acme.com', body: 'See you on the bridge.' });
  check('teams_send_meeting_chat posts as participant', chatPost.data?.body === 'See you on the bridge.', chatPost.text);
  const chatList = await tool('teams_list_meeting_chat', { eventId: evtId });
  check('teams_list_meeting_chat returns message', chatList.data?.messages?.length === 1);
  const outsider = await tool('teams_send_meeting_chat', { eventId: evtId, author: 'sofia.rossi@acme.com', body: 'I am not invited' });
  check('non-participant cannot post in meeting chat', outsider.isError === true);
  const avail = await tool('calendar_check_availability', { emails: ['priya.sharma@acme.com', 'diego.morales@acme.com'], start: startAt.toISOString(), end: endAt.toISOString() });
  const priyaAvail = avail.data?.results?.find((r) => r.email === 'priya.sharma@acme.com');
  check('calendar_check_availability reports busy for attendee', avail.data?.allFree === false && priyaAvail?.busy?.some((b) => b.eventId === evtId));
  const updEvt = await tool('calendar_update_event', { eventId: evtId, actor: 'alex.chen@acme.com', title: `[smoke ${TS}] Teams sync (updated)`, onlineMeeting: false });
  check('calendar_update_event updates title and removes Teams link', updEvt.data?.title?.includes('(updated)') && updEvt.data?.isOnline === false && updEvt.data?.meetingCode === null);
  const notOrg = await tool('calendar_cancel_event', { eventId: evtId, actor: 'priya.sharma@acme.com' });
  check('non-organizer cannot cancel event', notOrg.isError === true);
  const cancel = await tool('calendar_cancel_event', { eventId: evtId, actor: 'alex.chen@acme.com' });
  check('organizer can cancel event', cancel.data?.cancelled === true);
  const rsvpAfter = await tool('calendar_respond_invite', { eventId: evtId, email: 'priya.sharma@acme.com', response: 'declined' });
  check('cannot RSVP to a cancelled meeting', rsvpAfter.isError === true);

  // ── Slack-style chat ────────────────────────────────────────
  console.log('\nSlack-style chat');
  const channels = await tool('chat_list_channels', { includeDms: true });
  check('chat_list_channels returns seeded channels', channels.data?.length >= 7 && channels.data.some((c) => c.name === 'general'));
  const chName = `smoke-${TS}`;
  const ch = await tool('chat_create_channel', { name: chName, topic: 'Smoke test channel', purpose: 'Testing', createdBy: 'alex.chen@acme.com', members: ['priya.sharma@acme.com'] });
  check('chat_create_channel creates channel with members', ch.data?.name === chName && ch.data?.memberCount === 2, ch.text);
  const post = await tool('chat_post_message', { channel: chName, body: `Hello smoke ${TS}`, author: 'alex.chen@acme.com' });
  check('chat_post_message posts as author', post.data?.id && post.data?.authorName === 'Alex Chen');
  const replyMsg = await tool('chat_post_message', { channel: chName, body: 'Threaded reply', author: 'priya.sharma@acme.com', parentId: post.data.id });
  check('chat_post_message supports threaded replies', replyMsg.data?.parentId === post.data.id);
  const thread = await tool('chat_get_thread', { messageId: post.data.id });
  check('chat_get_thread returns parent + replies', thread.data?.parent?.id === post.data.id && thread.data?.replies?.length === 1);
  const msgs = await tool('chat_list_messages', { channel: chName });
  check('chat_list_messages shows replyCount on parent', msgs.data?.messages?.length === 1 && msgs.data?.messages?.[0]?.replyCount === 1);
  const chatSearch = await tool('chat_search_messages', { query: `Hello smoke ${TS}`, channel: chName });
  check('chat_search_messages finds message', chatSearch.data?.total === 1);
  const dm = await tool('chat_send_dm', { from: 'alex.chen@acme.com', to: 'diego.morales@acme.com', body: `[smoke ${TS}] ping` });
  check('chat_send_dm creates/uses DM channel', dm.data?.channel?.name?.startsWith('dm-') && dm.data?.with === 'diego.morales@acme.com', dm.text);
  const dms = await tool('chat_list_dms', { email: 'diego.morales@acme.com' });
  check('chat_list_dms includes new conversation', dms.data?.some((d) => d.name === dm.data.channel.name));


  // Slack conversation integration helpers
  const cursorStart = await tool('chat_get_updates', { channel: chName, email: 'alex.chen@acme.com' });
  check('chat_get_updates without afterId returns a cursor and no history', cursorStart.isError === false && cursorStart.data?.cursor > 0 && cursorStart.data?.messages?.length === 0, cursorStart.text?.slice(0, 200));
  const clientId = `smoke-cmsg-${TS}`;
  const slackNew = await tool('chat_post_message', { channel: chName, body: `Conversation reply ${TS}`, author: 'priya.sharma@acme.com', clientMsgId: clientId });
  const slackDup = await tool('chat_post_message', { channel: chName, body: `Conversation reply ${TS}`, author: 'priya.sharma@acme.com', clientMsgId: clientId });
  check('chat_post_message clientMsgId makes retries idempotent', slackNew.data?.id && slackDup.data?.id === slackNew.data.id && slackDup.data?.duplicate === true, slackDup.text?.slice(0, 180));
  const slackUpdates = await tool('chat_get_updates', { channel: chName, email: 'alex.chen@acme.com', afterId: cursorStart.data.cursor });
  check('chat_get_updates returns new message after cursor with channel info', slackUpdates.data?.messages?.length === 1 && slackUpdates.data.messages[0].body === `Conversation reply ${TS}` && slackUpdates.data.messages[0].channelName === chName && slackUpdates.data.cursor === slackNew.data.id, slackUpdates.text?.slice(0, 220));
  const ownSlack = await tool('chat_post_message', { channel: chName, body: `Own note ${TS}`, author: 'alex.chen@acme.com' });
  const updatesOwnExcluded = await tool('chat_get_updates', { channel: chName, email: 'alex.chen@acme.com', afterId: slackUpdates.data.cursor });
  check('chat_get_updates excludes own messages by default and advances cursor', updatesOwnExcluded.data?.messages?.length === 0 && updatesOwnExcluded.data?.cursor === ownSlack.data.id, updatesOwnExcluded.text?.slice(0, 180));
  const updatesOwnIncluded = await tool('chat_get_updates', { channel: chName, email: 'alex.chen@acme.com', afterId: slackUpdates.data.cursor, includeOwn: true });
  check('chat_get_updates includeOwn returns own message', updatesOwnIncluded.data?.messages?.length === 1 && updatesOwnIncluded.data.messages[0].authorEmail === 'alex.chen@acme.com');
  const longPollP = tool('chat_get_updates', { channel: chName, email: 'alex.chen@acme.com', afterId: updatesOwnIncluded.data.cursor, waitSeconds: 3 });
  await new Promise((r) => setTimeout(r, 450));
  const slackLongPost = await tool('chat_post_message', { channel: chName, body: `Long poll reply ${TS}`, author: 'priya.sharma@acme.com' });
  const longPollRes = await longPollP;
  check('chat_get_updates long-poll waits for a new message', longPollRes.data?.messages?.length === 1 && longPollRes.data.messages[0].body === `Long poll reply ${TS}` && longPollRes.data.cursor === slackLongPost.data.id, longPollRes.text?.slice(0, 220));
  const editWrong = await tool('chat_edit_message', { messageId: slackNew.data.id, body: 'nope', actor: 'alex.chen@acme.com' });
  check('chat_edit_message rejects non-author', editWrong.isError === true && /author/i.test(editWrong.text), editWrong.text);
  const editOk = await tool('chat_edit_message', { messageId: slackNew.data.id, body: `Conversation reply ${TS} (edited)`, actor: 'priya.sharma@acme.com' });
  check('chat_edit_message updates body + editedAt', editOk.data?.body?.includes('(edited)') && Boolean(editOk.data?.editedAt) && editOk.data?.editedBy === 'priya.sharma@acme.com', editOk.text?.slice(0, 200));
  const reactAdd = await tool('chat_add_reaction', { messageId: slackNew.data.id, emoji: 'thumbsup', email: 'alex.chen@acme.com' });
  check('chat_add_reaction adds emoji and reaction details', reactAdd.data?.reactionDetails?.some((r) => r.emoji === 'thumbsup' && r.count === 1 && r.users.includes('alex.chen@acme.com')), reactAdd.text?.slice(0, 200));
  const reactAdd2 = await tool('chat_add_reaction', { messageId: slackNew.data.id, emoji: '👍', email: 'priya.sharma@acme.com' });
  const reactRemove = await tool('chat_remove_reaction', { messageId: slackNew.data.id, emoji: 'thumbsup', email: 'alex.chen@acme.com' });
  check('chat_remove_reaction removes only the actor reaction', reactAdd2.data?.reactionDetails?.length === 2 && reactRemove.data?.reactionDetails?.length === 1 && reactRemove.data.reactionDetails[0].emoji === '👍', reactRemove.text?.slice(0, 200));
  const unreadBefore = await tool('chat_list_unread', { email: 'alex.chen@acme.com' });
  const unreadCh = unreadBefore.data?.channels?.find((c) => c.name === chName);
  check('chat_list_unread reports unread messages for member', unreadCh?.unreadCount >= 3 && unreadBefore.data?.totalUnread >= unreadCh.unreadCount, unreadBefore.text?.slice(0, 200));
  const markRead = await tool('chat_mark_read', { channel: chName, email: 'alex.chen@acme.com' });
  const unreadAfter = await tool('chat_list_unread', { email: 'alex.chen@acme.com' });
  check('chat_mark_read resets unread for the channel', markRead.data?.unreadCount === 0 && markRead.data?.lastReadMessageId >= slackLongPost.data.id && (unreadAfter.data?.channels?.find((c) => c.name === chName)?.unreadCount ?? -1) === 0, markRead.text?.slice(0, 180));
  const markReadNonMember = await tool('chat_mark_read', { channel: chName, email: 'marcus.johnson@acme.com' });
  check('chat_mark_read requires channel membership (403)', markReadNonMember.isError === true && /not a member/i.test(markReadNonMember.text), markReadNonMember.text);
  const delWrong = await tool('chat_delete_message', { messageId: slackNew.data.id, actor: 'alex.chen@acme.com' });
  check('chat_delete_message rejects non-author', delWrong.isError === true && /author/i.test(delWrong.text), delWrong.text);
  const delOk = await tool('chat_delete_message', { messageId: slackNew.data.id, actor: 'priya.sharma@acme.com' });
  const listAfterDel = await tool('chat_list_messages', { channel: chName });
  check('chat_delete_message soft-deletes to a tombstone', delOk.data?.isDeleted === true && delOk.data?.body === 'This message was deleted.' && listAfterDel.data?.messages?.some((m) => m.id === slackNew.data.id && m.isDeleted), delOk.text?.slice(0, 200));
  const updatesAfterId = await tool('chat_list_messages', { channel: chName, afterId: slackUpdates.data.cursor });
  check('chat_list_messages supports afterId incremental fetch', updatesAfterId.data?.messages?.some((m) => m.id === slackLongPost.data.id), updatesAfterId.text?.slice(0, 180));

  // ── Telegram mock (bots + Bot API) ──────────────────────────
  console.log('\nTelegram mock');
  const tgSum = await tool('telegram_summary', {});
  check('telegram_summary initial bots/chats/messages/updates', tgSum.data?.bots?.total === 3 && tgSum.data?.bots?.active === 3 && tgSum.data?.chats?.total === 4 && tgSum.data?.chats?.private === 3 && tgSum.data?.chats?.supergroup === 1 && tgSum.data?.messages?.total === 10 && tgSum.data?.updates?.total === 5 && tgSum.data?.updates?.pending === 5, tgSum.text?.slice(0, 300));
  const tgBots = await tool('telegram_list_bots', {});
  check('telegram_list_bots returns bots with demo tokens + apiBasePath', tgBots.data?.length === 3 && tgBots.data[0].token.startsWith('7001001:') && tgBots.data[0].apiBasePath === '/api/telegram/bot/7001001:ACME-HELPDESK-9f2c1a7b', tgBots.text?.slice(0, 220));
  const tgMe = await tool('telegram_get_me', { bot: 'acme_helpdesk_bot' });
  check('telegram_get_me returns selected bot identity', tgMe.data?.botId === 7001001 && tgMe.data?.username === 'acme_helpdesk_bot' && tgMe.data?.firstName === 'Acme Helpdesk', tgMe.text?.slice(0, 160));
  const tgNewBot = await tool('telegram_register_bot', { username: `smoke_${TS}_bot`, firstName: 'Smoke Test', description: 'Bot API test bot', actor: 'alex.chen@acme.com' });
  check('telegram_register_bot creates bot + token', tgNewBot.isError === false && /^7001004:ACME-/.test(tgNewBot.data?.token || '') && tgNewBot.data?.ownerEmail === 'alex.chen@acme.com', tgNewBot.text?.slice(0, 220));
  const tgDupBot = await tool('telegram_register_bot', { username: `SMOKE_${TS}_BOT`, firstName: 'Dup' });
  check('duplicate Telegram bot username rejected (409)', tgDupBot.isError === true && /already exists/i.test(tgDupBot.text), tgDupBot.text);
  const tgBadBot = await tool('telegram_register_bot', { username: 'notvalid', firstName: 'Bad' });
  check('invalid Telegram bot username rejected', tgBadBot.isError === true && /end with "bot"|username/i.test(tgBadBot.text), tgBadBot.text);
  const tgAlexChats = await tool('telegram_list_chats', { email: 'alex.chen@acme.com' });
  check('telegram_list_chats returns Alex private bot chat with computed title + preview', tgAlexChats.data?.length === 1 && tgAlexChats.data[0].chatId === 700000101 && tgAlexChats.data[0].title === 'Acme Helpdesk Bot' && tgAlexChats.data[0].lastMessage?.text.includes('laptop'), tgAlexChats.text?.slice(0, 240));
  const tgChat = await tool('telegram_get_chat', { chatId: 700000101, email: 'alex.chen@acme.com' });
  check('telegram_get_chat returns members and chat metadata', tgChat.data?.chatId === 700000101 && tgChat.data?.type === 'private' && tgChat.data?.members?.length === 2 && tgChat.data?.members?.some((m) => m.type === 'bot' && m.username === 'acme_helpdesk_bot'), tgChat.text?.slice(0, 220));
  const tgMsgs = await tool('telegram_list_messages', { chatId: 700000101, email: 'alex.chen@acme.com' });
  check('telegram_list_messages returns seeded conversation with sender info', tgMsgs.data?.messages?.length === 3 && tgMsgs.data.messages[0].text === 'Hello' && tgMsgs.data.messages[2].text.includes('laptop') && tgMsgs.data.messages[2].fromType === 'user' && tgMsgs.data.messages[1].isBot === true, tgMsgs.text?.slice(0, 240));

  const tgUpd = await tool('telegram_get_updates', { bot: 'acme_helpdesk_bot' });
  check('telegram_get_updates returns pending helpdesk updates (seed)', tgUpd.data?.updates?.length === 3 && tgUpd.data.updates[0].message.text.includes('laptop') && tgUpd.data.updates[1].message.chatId === -700000201 && tgUpd.data.updates[2].message.text.includes('Payments API'), tgUpd.text?.slice(0, 260));
  const tgOff = tgUpd.data.nextOffset;
  const tgConfirmed = await tool('telegram_get_updates', { bot: 'acme_helpdesk_bot', offset: tgOff });
  check('telegram_get_updates offset confirms previous updates', tgConfirmed.data?.updates?.length === 0 && tgConfirmed.data?.confirmedOffset === tgOff - 1, tgConfirmed.text?.slice(0, 160));

  const tgHumanPost = await http('POST', '/api/telegram/chats/700000101/messages', { email: 'alex.chen@acme.com', text: `Can you help with a new monitor? ${TS}` }, { key: FULL_KEY });
  check('REST user message creates Telegram message + queues bot update', tgHumanPost.status === 201 && tgHumanPost.json?.messageId === 4 && tgHumanPost.json?.notifiedBots?.includes('@acme_helpdesk_bot'), JSON.stringify(tgHumanPost.json).slice(0, 220));
  const tgUpd2 = await tool('telegram_get_updates', { bot: 'acme_helpdesk_bot', offset: tgOff });
  check('agent getUpdates receives human message', tgUpd2.data?.updates?.length === 1 && tgUpd2.data.updates[0].message.text.includes('new monitor') && tgUpd2.data.updates[0].message.messageId === 4, tgUpd2.text?.slice(0, 220));
  await tool('telegram_get_updates', { bot: 'acme_helpdesk_bot', offset: tgUpd2.data.nextOffset });
  const tgTyping = await tool('telegram_send_chat_action', { bot: 'acme_helpdesk_bot', chatId: 700000101, action: 'typing' });
  const tgChatTyping = await tool('telegram_get_chat', { chatId: 700000101, email: 'alex.chen@acme.com' });
  check('telegram_send_chat_action typing visible in getChat', tgTyping.data?.ok === true && tgChatTyping.data?.typing?.length === 1 && tgChatTyping.data.typing[0].username === 'acme_helpdesk_bot', tgChatTyping.text?.slice(0, 200));
  const tgReply = await tool('telegram_send_message', { bot: 'acme_helpdesk_bot', chatId: 700000101, text: `Sure Alex — I opened ticket PRV-${TS}.`, replyToMessageId: 4 });
  check('telegram_send_message bot reply with reply preview', tgReply.isError === false && tgReply.data?.messageId === 5 && tgReply.data?.fromType === 'bot' && tgReply.data?.fromBotId === 7001001 && tgReply.data?.replyTo?.messageId === 4, tgReply.text?.slice(0, 220));
  const tgWrongSend = await tool('telegram_send_message', { bot: 'acme_hr_bot', chatId: 700000101, text: 'not a member' });
  check('bot not in chat cannot send message (403)', tgWrongSend.isError === true && /not a member/i.test(tgWrongSend.text), tgWrongSend.text);
  const tgWrongEdit = await tool('telegram_edit_message', { bot: 'acme_hr_bot', chatId: 700000101, messageId: 5, text: 'hack' });
  check('another bot cannot edit message (403)', tgWrongEdit.isError === true && /own messages/i.test(tgWrongEdit.text), tgWrongEdit.text);
  const tgEdit = await tool('telegram_edit_message', { bot: 'acme_helpdesk_bot', chatId: 700000101, messageId: 5, text: `Sure Alex — ticket PRV-${TS} is created.` });
  check('telegram_edit_message updates bot message + editedAt', tgEdit.data?.text?.includes(`PRV-${TS}`) && Boolean(tgEdit.data?.editedAt), tgEdit.text?.slice(0, 180));
  const tgDel = await tool('telegram_delete_message', { bot: 'acme_helpdesk_bot', chatId: 700000101, messageId: 5 });
  const tgMsgsAfter = await tool('telegram_list_messages', { chatId: 700000101, email: 'alex.chen@acme.com' });
  check('telegram_delete_message hides deleted bot message', tgDel.data?.deleted === true && tgMsgsAfter.data?.messages?.length === 4 && !tgMsgsAfter.data.messages.some((m) => m.messageId === 5), tgDel.text?.slice(0, 160));

  const tgGroup = await tool('telegram_open_chat', { type: 'supergroup', title: `Smoke TG Group ${TS}`, email: 'alex.chen@acme.com', members: ['marcus.johnson@acme.com'], bots: ['acme_hr_bot'] });
  check('telegram_open_chat creates supergroup with members + bot', tgGroup.isError === false && tgGroup.data?.chatId < 0 && tgGroup.data?.type === 'supergroup' && tgGroup.data?.members?.length === 3 && tgGroup.data?.bots?.[0]?.username === 'acme_hr_bot', tgGroup.text?.slice(0, 220));
  const tgGroupMsg = await tool('telegram_open_chat', { email: 'alex.chen@acme.com', bot: 'acme_hr_bot' });
  check('telegram_open_chat reuses/creates private bot chat', tgGroupMsg.data?.type === 'private' && tgGroupMsg.data?.chatId > 0, tgGroupMsg.text?.slice(0, 160));
  const tgPrivMsg = await http('POST', `/api/telegram/chats/${tgGroup.data.chatId}/messages`, { email: 'alex.chen@acme.com', text: `Hello HR bot in group ${TS}` }, { key: FULL_KEY });
  check('group user message notifies bot member', tgPrivMsg.status === 201 && tgPrivMsg.json?.notifiedBots?.includes('@acme_hr_bot'), JSON.stringify(tgPrivMsg.json).slice(0, 160));
  const tgHrUpdates = await tool('telegram_get_updates', { bot: 'acme_hr_bot', offset: 0 });
  check('HR bot getUpdates includes seeded PTO + new group message', tgHrUpdates.data?.updates?.some((u) => u.message.text.includes('PTO days')) && tgHrUpdates.data?.updates?.some((u) => u.message.text.includes('HR bot in group')), tgHrUpdates.text?.slice(0, 220));

  // Bot API compatibility endpoint (no suite API key — token in URL authenticates like api.telegram.org)
  const newBotToken = tgNewBot.data.token;
  const newPriv = await tool('telegram_open_chat', { email: 'alex.chen@acme.com', bot: newBotToken });
  const newChatId = newPriv.data.chatId;
  await http('POST', `/api/telegram/chats/${newChatId}/messages`, { email: 'alex.chen@acme.com', text: `Bot API inbound ${TS}` }, { key: FULL_KEY });
  const botGetMe = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/getMe`);
  const botGetMeJson = await botGetMe.json();
  check('Bot API getMe works with token URL (no suite key)', botGetMe.status === 200 && botGetMeJson.ok === true && botGetMeJson.result.is_bot === true && botGetMeJson.result.id === 7001004, JSON.stringify(botGetMeJson));
  const botBadToken = await fetch(`${BASE}/api/telegram/bot/7001004:WRONG-TOKEN/getMe`);
  const botBadJson = await botBadToken.json();
  check('Bot API bad token → 401 ok:false', botBadToken.status === 401 && botBadJson.ok === false && botBadJson.error_code === 401, JSON.stringify(botBadJson));
  const botUpdates = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/getUpdates`).then((r) => r.json());
  check('Bot API getUpdates returns Telegram Update with snake_case message', botUpdates.ok === true && Array.isArray(botUpdates.result) && botUpdates.result.length === 1 && botUpdates.result[0].update_id > 0 && botUpdates.result[0].message.message_id === 1 && botUpdates.result[0].message.chat.id === newChatId && botUpdates.result[0].message.from.is_bot === false && botUpdates.result[0].message.text.includes('Bot API inbound'), JSON.stringify(botUpdates).slice(0, 260));
  const nextOffsetBot = botUpdates.result[0].update_id + 1;
  const botUpdatesEmpty = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/getUpdates?offset=${nextOffsetBot}`).then((r) => r.json());
  check('Bot API getUpdates offset confirms update', botUpdatesEmpty.ok === true && botUpdatesEmpty.result.length === 0, JSON.stringify(botUpdatesEmpty));
  const botSentRes = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: newChatId, text: `Bot API reply ${TS}`, reply_to_message_id: 1 }) });
  const botSent = await botSentRes.json();
  check('Bot API sendMessage returns snake_case Message with reply', botSentRes.status === 200 && botSent.ok === true && botSent.result.message_id === 2 && botSent.result.from.is_bot === true && botSent.result.from.username === `smoke_${TS}_bot` && botSent.result.reply_to_message?.message_id === 1 && botSent.result.chat.id === newChatId, JSON.stringify(botSent).slice(0, 260));
  const botEdited = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/editMessageText`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: newChatId, message_id: 2, text: `Bot API reply edited ${TS}` }) }).then((r) => r.json());
  check('Bot API editMessageText works', botEdited.ok === true && botEdited.result.text.includes('edited') && typeof botEdited.result.edit_date === 'number', JSON.stringify(botEdited).slice(0, 200));
  const botAction = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/sendChatAction`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ chat_id: String(newChatId), action: 'typing' }).toString() }).then((r) => r.json());
  check('Bot API accepts urlencoded sendChatAction', botAction.ok === true && botAction.result === true, JSON.stringify(botAction));
  const botChat = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/getChat?chat_id=${newChatId}`).then((r) => r.json());
  check('Bot API getChat returns private chat shape', botChat.ok === true && botChat.result.id === newChatId && botChat.result.type === 'private' && botChat.result.first_name === 'Alex', JSON.stringify(botChat));
  const botDeleted = await fetch(`${BASE}/api/telegram/bot/${newBotToken}/deleteMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: newChatId, message_id: 2 }) }).then((r) => r.json());
  check('Bot API deleteMessage returns true', botDeleted.ok === true && botDeleted.result === true, JSON.stringify(botDeleted));
  const botHistory = await tool('telegram_list_messages', { chatId: newChatId, email: 'alex.chen@acme.com' });
  check('Bot API messages visible in UI history; deleted message hidden', botHistory.data?.messages?.length === 1 && botHistory.data.messages[0].text.includes('Bot API inbound'), botHistory.text?.slice(0, 200));
  const tgSearch = await tool('telegram_search_messages', { q: `Bot API inbound ${TS}`, email: 'alex.chen@acme.com' });
  check('telegram_search_messages finds message', tgSearch.data?.total >= 1 && tgSearch.data.messages.some((m) => m.chatId === newChatId), tgSearch.text?.slice(0, 180));

  // ── Confluence-style docs ───────────────────────────────────
  console.log('\nConfluence-style docs');
  const spaces = await tool('docs_list_spaces', {});
  check('docs_list_spaces returns 4 spaces', spaces.data?.length === 4);
  const page = await tool('docs_create_page', { space: 'ENG', title: `[smoke ${TS}] Incident checklist`, body: '# Incident checklist\n\n- [ ] Page on-call\n- [ ] Open bridge', author: 'alex.chen@acme.com' });
  const pageId = page.data?.id;
  check('docs_create_page creates page v1', page.data?.version === 1 && page.data?.spaceKey === 'ENG', page.text);
  const pageUpd = await tool('docs_update_page', { pageId, title: `[smoke ${TS}] Incident checklist v2`, body: '# Incident checklist v2\n\nUpdated body', actor: 'priya.sharma@acme.com' });
  check('docs_update_page creates v2 and tracks editor', pageUpd.data?.version === 2 && pageUpd.data?.lastEditorEmail === 'priya.sharma@acme.com');
  const pageComment = await tool('docs_add_comment', { pageId, body: 'Looks good.', author: 'marcus.johnson@acme.com' });
  check('docs_add_comment adds comment', pageComment.data?.pageId === pageId);
  const pageDetail = await tool('docs_get_page', { pageId });
  check('docs_get_page includes comments + versions', pageDetail.data?.comments?.length === 1 && pageDetail.data?.versions?.length === 2);
  const pageV1 = await tool('docs_get_version', { pageId, version: 1 });
  check('docs_get_version returns original body', pageV1.data?.body?.includes('Page on-call'));
  const docSearch = await tool('docs_search_pages', { query: `smoke ${TS}` });
  check('docs_search_pages finds new page', docSearch.data?.pages?.some((p) => p.id === pageId));
  const pageDel = await tool('docs_delete_page', { pageId });
  check('docs_delete_page removes page', pageDel.data?.deleted === true);

  // ── ServiceNow-style ITSM ───────────────────────────────────
  console.log('\nServiceNow-style ITSM');
  const groups = await tool('itsm_list_groups', {});
  check('itsm_list_groups returns 5 groups', groups.data?.length === 5);
  const summary = await tool('itsm_summary', {});
  check('itsm_summary returns open counts', typeof summary.data?.open === 'number' && summary.data?.byState);
  const ticket = await tool('itsm_create_ticket', { type: 'incident', shortDescription: `[smoke ${TS}] Checkout errors spiking`, description: 'Smoke incident', category: 'Application', priority: 'P2', assigneeEmail: 'diego.morales@acme.com', assignmentGroup: 'Application Support' });
  const ticketNo = ticket.data?.number;
  check('itsm_create_ticket generates INC number + SLA', /^INC\d{7}$/.test(ticketNo || '') && ticket.data?.slaDueAt && ticket.data?.state === 'New', ticket.text);
  const tUpd = await tool('itsm_update_ticket', { number: ticketNo, state: 'In Progress', priority: 'P1' });
  check('itsm_update_ticket updates state and priority', tUpd.data?.state === 'In Progress' && tUpd.data?.priority === 'P1');
  const tNote = await tool('itsm_add_comment', { number: ticketNo, body: 'Investigating connection pool metrics.', isWorkNote: true });
  check('itsm_add_comment stores work note', tNote.data?.isWorkNote === true);
  const tResolve = await tool('itsm_resolve_ticket', { number: ticketNo, resolutionNotes: 'Pool limit increased.' });
  check('itsm_resolve_ticket sets Resolved + resolvedAt', tResolve.data?.state === 'Resolved' && Boolean(tResolve.data?.resolvedAt));
  const tGet = await tool('itsm_get_ticket', { number: ticketNo });
  check('itsm_get_ticket returns comments', tGet.data?.comments?.length === 1);
  const badGroup = await tool('itsm_create_ticket', { shortDescription: 'bad group', assignmentGroup: 'No Such Group' });
  check('unknown assignment group is rejected', badGroup.isError === true);

  // ── Workday-style people ────────────────────────────────────
  console.log('\nWorkday-style people');
  const emps = await tool('people_list_employees', { department: 'Engineering' });
  check('people_list_employees filters by department', emps.data?.length === 8 && emps.data.some((e) => e.email === 'priya.sharma@acme.com') && emps.data.some((e) => e.email === 'lucas.meyer@acme.com') && !emps.data.some((e) => e.department !== 'Engineering'), `got ${emps.data?.length}`);
  const emp = await tool('people_get_employee', { email: 'alex.chen@acme.com' });
  check('people_get_employee returns manager + reports', emp.data?.manager?.email === 'meera.nair@acme.com' && emp.data?.directReportsList?.length === 4);
  const mon = nextWeekday(new Date(), 120, 1);
  const tue = (() => { const d = new Date(`${mon}T00:00:00`); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const pto = await tool('people_submit_time_off', { employeeEmail: 'emily.zhang@acme.com', type: 'PTO', startDate: mon, endDate: tue, reason: 'Smoke test vacation' });
  check('people_submit_time_off calculates business days + approver', pto.data?.days === 2 && pto.data?.approverEmail === 'marcus.johnson@acme.com' && pto.data?.status === 'pending', pto.text);
  const overlap = await tool('people_submit_time_off', { employeeEmail: 'emily.zhang@acme.com', type: 'PTO', startDate: mon, endDate: tue, reason: 'Overlap' });
  check('overlapping time-off request rejected', overlap.isError === true);
  const unauthorized = await tool('people_decide_time_off', { id: pto.data.id, decision: 'approve', actor: 'diego.morales@acme.com' });
  check('non-approver cannot decide request', unauthorized.isError === true);
  const approved = await tool('people_decide_time_off', { id: pto.data.id, decision: 'approve', actor: 'marcus.johnson@acme.com', note: 'Enjoy!' });
  check('approver approves request', approved.data?.status === 'approved' && approved.data?.decisionNote === 'Enjoy!');
  const decidedAgain = await tool('people_decide_time_off', { id: pto.data.id, decision: 'reject', actor: 'marcus.johnson@acme.com' });
  check('already-decided request cannot be decided again', decidedAgain.isError === true);
  const out = await tool('people_who_is_out', { start: mon, end: tue });
  check('people_who_is_out includes approved leave', out.data?.people?.some((p) => p.employeeEmail === 'emily.zhang@acme.com'));

  // ── Salesforce-style CRM ────────────────────────────────────
  console.log('\nSalesforce-style CRM');
  const crmSummary = await tool('crm_pipeline_summary', {});
  check('crm_pipeline_summary returns pipeline + stage breakdown', crmSummary.data?.openPipeline?.totalAmount > 0 && crmSummary.data?.byStage?.length === 10);
  const lead = await tool('crm_create_lead', { name: `[smoke ${TS}] Jane Buyer`, company: 'Smoke Co', title: 'VP Ops', email: 'jane@smokeco.example', source: 'Web', rating: 'Hot', notes: 'Smoke test lead' });
  check('crm_create_lead creates lead with owner', Boolean(lead.data?.id) && lead.data?.status === 'New' && lead.data?.ownerEmail === 'alex.chen@acme.com', lead.text);
  const leadUpd = await tool('crm_update_lead', { leadId: lead.data.id, status: 'Qualified' });
  check('crm_update_lead updates status', leadUpd.data?.status === 'Qualified');
  const opp = await tool('crm_create_opportunity', { name: `[smoke ${TS}] Smoke deal`, accountId: 1, stage: 'Prospecting', amount: 20000, closeDate: nextWeekday(new Date(), 30, 5) });
  check('crm_create_opportunity defaults probability from stage', opp.data?.probability === 10 && opp.data?.weightedAmount === 2000, opp.text);
  const oppUpd = await tool('crm_update_opportunity', { opportunityId: opp.data.id, stage: 'Negotiation/Review', nextStep: 'Send redlines' });
  check('crm_update_opportunity recalculates probability on stage change', oppUpd.data?.probability === 80 && oppUpd.data?.weightedAmount === 16000);
  const act = await tool('crm_create_activity', { subject: `[smoke ${TS}] Follow up call`, type: 'Call', dueDate: nextWeekday(new Date(), 2, 3), relatedToType: 'Opportunity', relatedToId: opp.data.id });
  check('crm_create_activity creates activity', Boolean(act.data?.id) && act.data?.status === 'Open', act.text);
  const actUpd = await tool('crm_update_activity', { activityId: act.data.id, status: 'Completed' });
  check('crm_update_activity marks completed', actUpd.data?.status === 'Completed');

  // ── Okta-style identity ─────────────────────────────────────
  console.log('\nOkta-style identity');
  const idnUsers = await tool('identity_list_users', {});
  check('identity_list_users returns users with lifecycle status', idnUsers.data?.length >= 15 && idnUsers.data.every((u) => typeof u.groupCount === 'number'));
  const idnApps = await tool('identity_list_apps', {});
  check('identity_list_apps returns 10 apps', idnApps.data?.length === 10);
  const grpName = `smoke-group-${TS}`;
  const grp = await tool('identity_create_group', { name: grpName, description: 'Smoke test group', actor: 'alex.chen@acme.com' });
  check('identity_create_group creates group', grp.data?.name === grpName, grp.text);
  const added = await tool('identity_add_group_member', { group: grpName, email: 'diego.morales@acme.com', actor: 'alex.chen@acme.com' });
  check('identity_add_group_member adds member', added.data?.members?.some((m) => m.email === 'diego.morales@acme.com'));
  const beforeApps = await tool('identity_get_user', { email: 'diego.morales@acme.com' });
  check('diego does not have Salesforce before group assignment', !beforeApps.data?.apps?.some((a) => a.name === 'Salesforce'));
  const assigned = await tool('identity_assign_app', { app: 'Salesforce', targetType: 'group', targetId: grpName, actor: 'alex.chen@acme.com' });
  check('identity_assign_app assigns app to group', assigned.data?.groups?.some((g) => g.name === grpName));
  const afterApps = await tool('identity_get_user', { email: 'diego.morales@acme.com' });
  check('group app assignment grants effective app access', afterApps.data?.apps?.some((a) => a.name === 'Salesforce') && afterApps.data?.groups?.some((g) => g.name === grpName));
  const unassigned = await tool('identity_unassign_app', { app: 'Salesforce', targetType: 'group', targetId: grpName, actor: 'alex.chen@acme.com' });
  check('identity_unassign_app removes assignment', !unassigned.data?.groups?.some((g) => g.name === grpName));
  const removed = await tool('identity_remove_group_member', { group: grpName, email: 'diego.morales@acme.com', actor: 'alex.chen@acme.com' });
  check('identity_remove_group_member removes member', removed.data?.members?.length === 0);
  const delGrp = await tool('identity_delete_group', { group: grpName, actor: 'alex.chen@acme.com' });
  check('identity_delete_group deletes group', delGrp.data?.deleted === true);
  const idnEvents = await tool('identity_list_events', { limit: 10 });
  check('identity_list_events records audit trail', idnEvents.data?.some((e) => e.eventType === 'group.lifecycle.create' && e.target === grpName));

  // ── Training management (LMS) ───────────────────────────────
  console.log('\nTraining management');
  const tSum = await tool('training_summary', {});
  check('training_summary reports courses, classes, enrollments and trainers', tSum.data?.courses?.total === 8 && tSum.data?.courses?.fresher === 3 && tSum.data?.courses?.ojt === 2 && tSum.data?.courses?.employee === 3 && tSum.data?.classes?.total === 8 && tSum.data?.enrollments?.total === 19 && tSum.data?.enrollments?.completed === 10 && tSum.data?.trainers?.masterTrainers === 6 && tSum.data?.trainers?.trainerOfficers === 3, tSum.text?.slice(0, 240));
  const tFresher = await tool('training_list_courses', { audience: 'fresher' });
  check('training_list_courses filters by audience', tFresher.data?.length === 3 && tFresher.data.every((c) => c.audience === 'fresher'), `got ${tFresher.data?.length}`);
  const tDraft = await tool('training_list_courses', { status: 'draft' });
  check('training_list_courses filters by status', tDraft.data?.length === 1 && tDraft.data[0]?.code === 'FR-103');
  const fr101 = await tool('training_get_course', { course: 'FR-101' });
  check('FR-101 has 4 exams incl. one final and total weight 100', fr101.data?.exams?.length === 4 && fr101.data.exams.filter((e) => e.isFinal).length === 1 && fr101.data.totalWeight === 100 && fr101.data.classes.length === 2, fr101.text?.slice(0, 200));
  const trainersList = await tool('training_list_trainers', { role: 'master_trainer' });
  check('training_list_trainers filters by role', trainersList.data?.length === 6 && trainersList.data.every((t) => t.trainerRole === 'master_trainer'));
  const classesList = await tool('training_list_classes', { status: 'completed' });
  check('training_list_classes filters by status', classesList.data?.length === 3, `got ${classesList.data?.length}`);
  const allClasses = await tool('training_list_classes', {});
  const fr101Class = allClasses.data.find((c) => c.code === 'FR-101-2026-11');
  const fr101Detail = await tool('training_get_class', { classId: fr101Class.id });
  const minhTrainee = fr101Detail.data?.trainees?.find((t) => t.email === 'minh.tran@acme.com');
  check('FR-101-2026-11 has Master Trainer + Trainer Officer and 3 completed trainees with certificates', fr101Detail.data?.masterTrainer?.email === 'priya.sharma@acme.com' && fr101Detail.data?.trainerOfficer?.email === 'emily.zhang@acme.com' && fr101Detail.data?.stats?.completedCount === 3 && fr101Detail.data.trainees.every((t) => t.certificateNo && t.status === 'completed'), fr101Detail.text?.slice(0, 200));
  check('Minh practical retake recorded as attempt #2 and passed', minhTrainee?.progress?.exams?.find((e) => e.kind === 'practical')?.attempts === 2 && minhTrainee.progress.exams.find((e) => e.kind === 'practical').passed === true && minhTrainee.progress.passedExams === 4);
  const lucasTr = await tool('training_get_transcript', { email: 'lucas.meyer@acme.com' });
  check('lucas transcript shows completed bootcamp with certificate', lucasTr.data?.summary?.enrollments === 2 && lucasTr.data?.summary?.completed === 1 && lucasTr.data?.summary?.certificates?.length === 1 && /^ACME-\d{4}-FR101-\d{4}$/.test(lucasTr.data.summary.certificates[0].certificateNo || ''), lucasTr.text?.slice(0, 240));

  const TCODE = `SMK-${TS.toUpperCase()}`;
  const tCourse = await tool('training_create_course', { code: TCODE, title: `Smoke course ${TS}`, audience: 'fresher', durationHours: 10, actor: 'priya.sharma@acme.com' });
  check('training_create_course auto-creates a default final exam (weight 100)', tCourse.isError === false && tCourse.data?.exams?.length === 1 && tCourse.data.exams[0].isFinal === true && tCourse.data.exams[0].weight === 100, tCourse.text?.slice(0, 220));
  const tQuiz = await tool('training_create_exam', { course: TCODE, title: 'Smoke quiz', kind: 'quiz', weight: 20, passScore: 60, durationMinutes: 30 });
  check('training_create_exam adds quiz with next sequence', tQuiz.data?.sequenceNo === 2 && tQuiz.data?.passScore === 60, tQuiz.text?.slice(0, 200));
  const finalExamId = tCourse.data.exams[0].id;
  const tDelFinal = await tool('training_delete_exam', { examId: finalExamId });
  check('deleting the only final exam is rejected', tDelFinal.isError === true && /final/i.test(tDelFinal.text), tDelFinal.text);
  const tKindFinal = await tool('training_update_exam', { examId: finalExamId, kind: 'quiz' });
  check('changing the only final exam to another kind is rejected', tKindFinal.isError === true, tKindFinal.text);
  const tBadExam = await tool('training_create_exam', { course: TCODE, title: 'Bad', passScore: 150, maxScore: 100 });
  check('passScore > maxScore rejected', tBadExam.isError === true);
  const tBadMaster = await tool('training_create_class', { course: TCODE, code: `${TCODE}-01`, name: 'Bad master', startDate: '2027-02-01', endDate: '2027-02-10', masterTrainer: 'emily.zhang@acme.com', trainerOfficer: 'sarah.kim@acme.com' });
  check('class creation enforces Master Trainer role', tBadMaster.isError === true && /master_trainer/.test(tBadMaster.text), tBadMaster.text);
  const tSame = await tool('training_create_class', { course: TCODE, code: `${TCODE}-01`, name: 'Same person', startDate: '2027-02-01', endDate: '2027-02-10', masterTrainer: 'priya.sharma@acme.com', trainerOfficer: 'priya.sharma@acme.com' });
  check('Master Trainer and Trainer Officer must be different people', tSame.isError === true, tSame.text);
  const tClass = await tool('training_create_class', { course: TCODE, code: `${TCODE}-01`, name: 'Smoke class', startDate: '2027-02-01', endDate: '2027-02-10', masterTrainer: 'priya.sharma@acme.com', trainerOfficer: 'emily.zhang@acme.com', maxSeats: 2, actor: 'priya.sharma@acme.com' });
  check('training_create_class creates class with valid trainers', tClass.isError === false && tClass.data?.masterTrainer?.email === 'priya.sharma@acme.com' && tClass.data?.trainerOfficer?.email === 'emily.zhang@acme.com' && tClass.data?.stats?.seatsLeft === 2, tClass.text?.slice(0, 200));
  const tWrongAud = await tool('training_add_trainee', { classId: tClass.data.id, email: 'alex.chen@acme.com' });
  check('addTrainee rejects employee whose type does not match course audience', tWrongAud.isError === true && /audience/.test(tWrongAud.text), tWrongAud.text);
  const tAdd1 = await tool('training_add_trainee', { classId: tClass.data.id, email: 'lucas.meyer@acme.com' });
  const tAdd2 = await tool('training_add_trainee', { classId: tClass.data.id, email: 'minh.tran@acme.com' });
  check('trainees matching the audience are enrolled', tAdd1.isError === false && tAdd2.isError === false && tAdd1.data?.trainees?.some((t) => t.email === 'lucas.meyer@acme.com' && t.traineeType === 'fresher') && tAdd2.data?.stats?.traineeCount === 2, tAdd1.text?.slice(0, 200));
  const tFull = await tool('training_add_trainee', { classId: tClass.data.id, email: 'ethan.wright@acme.com' });
  check('enrolling beyond maxSeats is rejected', tFull.isError === true && /full/i.test(tFull.text), tFull.text);
  const tOver = await tool('training_record_exam_result', { examId: tQuiz.data.id, classId: tClass.data.id, traineeEmail: 'lucas.meyer@acme.com', score: 120 });
  check('exam score above maxScore rejected', tOver.isError === true);
  const tFail = await tool('training_record_exam_result', { examId: tQuiz.data.id, classId: tClass.data.id, traineeEmail: 'lucas.meyer@acme.com', score: 50, actor: 'emily.zhang@acme.com' });
  check('failed quiz recorded as failed attempt', tFail.data?.result?.result === 'failed' && tFail.data?.enrollment?.status === 'in_progress', tFail.text?.slice(0, 200));
  const tPass = await tool('training_record_exam_result', { examId: tQuiz.data.id, classId: tClass.data.id, traineeEmail: 'lucas.meyer@acme.com', score: 80, actor: 'emily.zhang@acme.com' });
  check('retake increments attempt_no and passes', tPass.data?.result?.result === 'passed' && tPass.data?.result?.attemptNo === 2 && tPass.data?.progress?.passedExams === 1, tPass.text?.slice(0, 200));
  const tFinal = await tool('training_record_exam_result', { examId: finalExamId, classId: tClass.data.id, traineeEmail: 'lucas.meyer@acme.com', score: 75, actor: 'priya.sharma@acme.com' });
  check('passing all exams completes enrollment with certificate number', tFinal.data?.enrollment?.status === 'completed' && tFinal.data?.enrollment?.certificateNo?.startsWith(`ACME-${new Date().getFullYear()}-`) && /SMK/.test(tFinal.data.enrollment.certificateNo), tFinal.text?.slice(0, 240));
  const tTr2 = await tool('training_get_transcript', { email: 'lucas.meyer@acme.com' });
  check('transcript includes the new course certificate', tTr2.data?.summary?.certificates?.some((c) => c.courseCode === TCODE), tTr2.text?.slice(0, 200));
  const tDelCourseBusy = await tool('training_delete_course', { course: TCODE });
  check('course with classes cannot be deleted', tDelCourseBusy.isError === true && /class/i.test(tDelCourseBusy.text), tDelCourseBusy.text);
  await tool('training_delete_class', { classId: tClass.data.id });
  const tDelCourse = await tool('training_delete_course', { course: TCODE });
  const tGone = await tool('training_list_courses', { q: TCODE });
  check('class and course deleted', tDelCourse.isError === false && Array.isArray(tGone.data) && tGone.data.length === 0, tDelCourse.text?.slice(0, 160));

  // ── Meeting room booking ────────────────────────────────────
  console.log('\nMeeting room booking');
  const ymdLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const localToday = ymdLocal(new Date());
  const tomorrow = ymdLocal(new Date(Date.now() + 86400000));
  const rSum = await tool('rooms_summary', {});
  check('rooms_summary reports rooms, today bookings and utilization', rSum.data?.rooms?.total === 9 && rSum.data?.rooms?.active === 8 && rSum.data?.rooms?.maintenance === 1 && rSum.data?.rooms?.totalSeats === 110 && rSum.data?.today?.bookings >= 7 && typeof rSum.data?.today?.utilization === 'number', rSum.text?.slice(0, 260));
  const rList = await tool('rooms_list', {});
  const marina = rList.data?.find((r) => r.name === 'Marina');
  const titan = rList.data?.find((r) => r.name === 'Titan');
  check('rooms_list returns rooms with max seats and 30-minute opening hours', rList.data?.length === 9 && marina?.openTime === '08:30' && marina?.closeTime === '11:00' && marina?.slotsPerDay === 5 && marina?.capacity === 6 && titan?.status === 'maintenance', JSON.stringify(marina));
  const avTom = await tool('rooms_availability', { date: tomorrow });
  const marinaAv = avTom.data?.rooms?.find((r) => r.room.name === 'Marina');
  check('availability: Marina is 5 blocks (08:30–11:00) with 3 free tomorrow', marinaAv?.totalSlots === 5 && marinaAv?.freeSlots === 3 && marinaAv?.slots?.[0]?.startTime === '08:30' && marinaAv?.slots?.[4]?.endTime === '11:00' && marinaAv?.booked?.length === 1, JSON.stringify(marinaAv?.slots?.map((sl) => [sl.startTime, sl.available])));
  const rName = `Smoke Room ${TS}`;
  const newRoom = await tool('rooms_create', { name: rName, capacity: 3, location: 'Smoke HQ', openTime: '8:30', closeTime: '11:00', amenities: ['tv', 'whiteboard'], actor: 'alex.chen@acme.com' });
  check('rooms_create normalizes opening hours and computes 5 blocks/day', newRoom.isError === false && newRoom.data?.openTime === '08:30' && newRoom.data?.closeTime === '11:00' && newRoom.data?.slotsPerDay === 5, newRoom.text?.slice(0, 220));
  const badRoomHours = await tool('rooms_create', { name: `Bad ${TS}`, capacity: 2, openTime: '08:45', closeTime: '11:00' });
  check('room opening hours off the 30-minute grid rejected', badRoomHours.isError === true && /30-minute|boundary|:00|:30/i.test(badRoomHours.text), badRoomHours.text);
  const roomId = newRoom.data.id;
  const offGrid = await tool('rooms_create_booking', { room: roomId, title: 'Off grid', date: tomorrow, startTime: '09:15', endTime: '10:00', organizer: 'alex.chen@acme.com' });
  check('booking start off the 30-minute grid rejected', offGrid.isError === true, offGrid.text);
  const afterClose = await tool('rooms_create_booking', { room: roomId, title: 'After close', date: tomorrow, startTime: '10:30', endTime: '11:30', organizer: 'alex.chen@acme.com' });
  check('booking outside opening hours rejected', afterClose.isError === true && /opening hours/i.test(afterClose.text), afterClose.text);
  const overCap = await tool('rooms_create_booking', { room: roomId, title: 'Too many', date: tomorrow, startTime: '09:00', endTime: '10:00', organizer: 'alex.chen@acme.com', attendees: ['priya.sharma@acme.com', 'marcus.johnson@acme.com', 'emily.zhang@acme.com'] });
  check('booking with organizer + attendees above max seats rejected', overCap.isError === true && /3/.test(overCap.text), overCap.text);
  const stranger = await tool('rooms_create_booking', { room: roomId, title: 'Stranger', date: tomorrow, startTime: '09:00', endTime: '10:00', organizer: 'nobody@nowhere.com' });
  check('organizer must be a directory account', stranger.isError === true && /directory|user|not found/i.test(stranger.text), stranger.text);
  const pastDate = await tool('rooms_create_booking', { room: roomId, title: 'Past', date: ymdLocal(new Date(Date.now() - 86400000)), startTime: '09:00', endTime: '10:00', organizer: 'alex.chen@acme.com' });
  check('booking in the past rejected', pastDate.isError === true, pastDate.text);
  const bk1 = await tool('rooms_create_booking', { room: roomId, title: 'Smoke sync', date: tomorrow, startTime: '08:30', endTime: '10:00', organizer: 'alex.chen@acme.com', attendees: ['priya.sharma@acme.com'], purpose: 'Smoke test', actor: 'alex.chen@acme.com' });
  check('booking created with account, attendee list, duration and seats left', bk1.isError === false && bk1.data?.startTime === '08:30' && bk1.data?.endTime === '10:00' && bk1.data?.durationMinutes === 90 && bk1.data?.participantCount === 2 && bk1.data?.seatsLeft === 1 && bk1.data?.organizerEmail === 'alex.chen@acme.com' && bk1.data?.attendeeDetails?.length === 1, bk1.text?.slice(0, 240));
  const roomOverlap = await tool('rooms_create_booking', { room: roomId, title: 'Overlap', date: tomorrow, startTime: '09:30', endTime: '10:30', organizer: 'priya.sharma@acme.com' });
  check('overlapping booking in the same room rejected (409)', roomOverlap.isError === true && /already booked/i.test(roomOverlap.text), roomOverlap.text);
  const bk2 = await tool('rooms_create_booking', { room: roomId, title: 'Back-to-back', date: tomorrow, startTime: '10:00', endTime: '11:00', organizer: 'priya.sharma@acme.com' });
  check('back-to-back booking allowed', bk2.isError === false && bk2.data?.startTime === '10:00' && bk2.data?.endTime === '11:00', bk2.text?.slice(0, 200));
  const updBk = await tool('rooms_update_booking', { bookingId: bk1.data.id, startTime: '08:30', endTime: '09:30', attendees: ['priya.sharma@acme.com', 'marcus.johnson@acme.com'], title: 'Smoke sync (updated)' });
  check('booking update changes time, attendees and title', updBk.data?.endTime === '09:30' && updBk.data?.participantCount === 3 && updBk.data?.title === 'Smoke sync (updated)', updBk.text?.slice(0, 220));
  const narrow = await tool('rooms_update', { room: roomId, closeTime: '10:00' });
  check('room update conflicting with upcoming bookings rejected', narrow.isError === true && /conflict/i.test(narrow.text), narrow.text);
  const maint = await tool('rooms_update', { room: roomId, status: 'maintenance' });
  check('setting room to maintenance with upcoming bookings rejected', maint.isError === true, maint.text);
  const canc = await tool('rooms_cancel_booking', { bookingId: bk2.data.id, actor: 'priya.sharma@acme.com', reason: 'Smoke cancel' });
  check('cancelling a booking keeps record with reason', canc.data?.status === 'cancelled' && canc.data?.cancelReason === 'Smoke cancel', canc.text?.slice(0, 200));
  const updCanc = await tool('rooms_update_booking', { bookingId: bk2.data.id, title: 'x' });
  check('cancelled booking cannot be updated', updCanc.isError === true, updCanc.text);
  const bk3 = await tool('rooms_create_booking', { room: roomId, title: 'Reuse freed slot', date: tomorrow, startTime: '10:00', endTime: '10:30', attendees: ['marcus.johnson@acme.com'] });
  check('cancelled slot is free again; organizer defaults to acting account', bk3.isError === false && bk3.data?.startTime === '10:00' && bk3.data?.organizerEmail === 'alex.chen@acme.com', bk3.text?.slice(0, 220));
  const avRoom = await tool('rooms_availability', { date: tomorrow, minCapacity: 1, amenities: ['tv'] });
  const trAv = avRoom.data?.rooms?.find((r) => r.room.name === rName);
  check('availability reflects booked blocks (08:30–09:30 and 10:00–10:30 busy)', trAv?.freeSlots === 2 && trAv.slots[2].available === true && trAv.slots[3].available === false && trAv.slots[4].available === true, JSON.stringify(trAv?.slots?.map((sl) => [sl.startTime, sl.available])));
  const tomBookings = await tool('rooms_list_bookings', { date: tomorrow, room: 'Marina' });
  check('rooms_list_bookings filters by date and room', tomBookings.data?.length === 1 && tomBookings.data[0]?.title === 'Interview debrief — Staff Engineer' && tomBookings.data[0]?.attendees?.length === 3, JSON.stringify(tomBookings.data?.map((b) => b.title)));
  await tool('rooms_cancel_booking', { bookingId: bk1.data.id });
  await tool('rooms_cancel_booking', { bookingId: bk3.data.id });
  const inact = await tool('rooms_update', { room: roomId, status: 'inactive' });
  check('room can be deactivated once no upcoming confirmed bookings remain', inact.data?.status === 'inactive', inact.text?.slice(0, 160));
  const delRoom = await tool('rooms_delete', { room: roomId });
  check('room with booking history cannot be deleted', delRoom.isError === true && /booking/i.test(delRoom.text), delRoom.text);

  // ── Employee competency assessment ──────────────────────────
  console.log('\nEmployee competency');
  const cSum = await tool('competency_summary', {});
  check('competency_summary reports framework and assessment pipeline', cSum.data?.competencies?.total === 13 && cSum.data?.assessments?.total === 11 && cSum.data?.assessments?.finalized === 5 && cSum.data?.assessments?.draft === 1 && cSum.data?.assessments?.selfSubmitted === 2 && cSum.data?.assessments?.managerReviewed === 3 && cSum.data?.assessments?.avgOverallScore > 3 && cSum.data?.assessments?.avgOverallScore < 4.5, cSum.text?.slice(0, 300));
  const cTech = await tool('competency_list_competencies', { category: 'technical' });
  check('competency_list_competencies filters by category', cTech.data?.length === 6 && cTech.data.every((c) => c.category === 'technical'), `got ${cTech.data?.length}`);
  const lucasAs = await tool('competency_list_assessments', { employee: 'lucas.meyer@acme.com', period: '2026-H2' });
  const lucasAsDetail = await tool('competency_get_assessment', { assessmentId: lucasAs.data[0]?.id });
  const recCodes = (lucasAsDetail.data?.recommendedCourses || []).map((c) => c.code).sort();
  check('Lucas finalized assessment: weighted 3.2 Proficient and 3 recommended courses', lucasAsDetail.data?.overallScore === 3.2 && lucasAsDetail.data?.overallLevel === 'Proficient' && lucasAsDetail.data?.items?.length === 10 && recCodes.join(',') === 'EMP-302,FR-103,OJT-201', JSON.stringify({ s: lucasAsDetail.data?.overallScore, l: lucasAsDetail.data?.overallLevel, rec: recCodes }));
  const diegoProf = await tool('competency_employee_profile', { email: 'diego.morales@acme.com' });
  const diegoRec = (diegoProf.data?.recommendedCourses || []).map((c) => c.code).sort();
  check('employee profile: history across periods, latest score and gap-driven courses', diegoProf.data?.assessments?.length === 2 && diegoProf.data?.latestAssessment?.period === '2026-H2' && diegoProf.data.assessments.find((a) => a.period === '2026-H1').overallScore < diegoProf.data.latestAssessment.overallScore && diegoRec.join(',') === 'EMP-301,FR-103', JSON.stringify({ rec: diegoRec, n: diegoProf.data?.assessments?.length }));

  const dupAs = await tool('competency_create_assessment', { employeeEmail: 'olivia.brown@acme.com', period: '2026-H2' });
  check('duplicate employee + period assessment rejected', dupAs.isError === true, dupAs.text);
  const newAs = await tool('competency_create_assessment', { employeeEmail: 'olivia.brown@acme.com', period: '2027-H1', reviewType: 'probation', dueDate: '2027-01-31', actor: 'sarah.kim@acme.com' });
  check('create assessment builds items from employee job family and defaults reviewer to manager', newAs.isError === false && newAs.data?.status === 'draft' && newAs.data?.items?.length === 6 && newAs.data?.reviewer?.email === 'sarah.kim@acme.com', newAs.text?.slice(0, 260));
  const asId = newAs.data.id;
  const mgrEarly = await tool('competency_submit_manager_review', { assessmentId: asId, ratings: newAs.data.items.map((i) => ({ competencyId: i.competencyId, rating: 3 })) });
  check('manager review before self-assessment rejected', mgrEarly.isError === true, mgrEarly.text);
  const partialSelf = await tool('competency_submit_self_assessment', { assessmentId: asId, ratings: [{ competencyCode: 'CORE-COMM', rating: 4 }] });
  check('partial self-assessment rejected (all items required)', partialSelf.isError === true && /Missing/i.test(partialSelf.text), partialSelf.text);
  const badRating = await tool('competency_submit_self_assessment', { assessmentId: asId, ratings: newAs.data.items.map((i) => ({ competencyId: i.competencyId, rating: 6 })) });
  check('rating outside 1–5 rejected', badRating.isError === true, badRating.text);
  const selfOk = await tool('competency_submit_self_assessment', { assessmentId: asId, ratings: newAs.data.items.map((i) => ({ competencyId: i.competencyId, rating: i.code === 'TECH-DATA' ? 2 : 4 })), comment: 'Smoke self', actor: 'olivia.brown@acme.com' });
  check('self-assessment submitted', selfOk.data?.status === 'self_submitted' && selfOk.data?.progress?.selfRated === 6 && selfOk.data?.items?.every((i) => i.managerRating === null), selfOk.text?.slice(0, 220));
  const mgrOk = await tool('competency_submit_manager_review', { assessmentId: asId, ratings: newAs.data.items.map((i) => ({ competencyId: i.competencyId, rating: i.code === 'TECH-DATA' ? 2 : 4, comment: i.code === 'TECH-DATA' ? 'Needs SQL practice' : undefined })), strengths: 'Strong communication', gaps: 'TECH-DATA', developmentPlan: 'Take FR-103', actor: 'sarah.kim@acme.com' });
  check('manager review submitted', mgrOk.data?.status === 'manager_reviewed' && mgrOk.data?.strengths === 'Strong communication', mgrOk.text?.slice(0, 200));
  const finOk = await tool('competency_finalize_assessment', { assessmentId: asId, actor: 'sarah.kim@acme.com' });
  check('finalize computes weighted score, level, finalizer and recommended courses', finOk.data?.status === 'finalized' && finOk.data?.overallScore === 3.69 && finOk.data?.overallLevel === 'Proficient' && finOk.data?.finalizedBy === 'sarah.kim@acme.com' && finOk.data?.recommendedCourses?.some((c) => c.code === 'FR-103'), finOk.text?.slice(0, 260));
  const finAgain = await tool('competency_finalize_assessment', { assessmentId: asId });
  check('already finalized assessment cannot be finalized again', finAgain.isError === true, finAgain.text);
  const delFin = await tool('competency_delete_assessment', { assessmentId: asId });
  check('finalized assessment cannot be deleted', delFin.isError === true, delFin.text);
  const oliviaProf = await tool('competency_employee_profile', { email: 'olivia.brown@acme.com' });
  check('employee profile reflects newly finalized assessment', oliviaProf.data?.latestAssessment?.period === '2027-H1' && oliviaProf.data?.skillProfile?.length === 6 && oliviaProf.data?.assessments?.length === 2, oliviaProf.text?.slice(0, 200));
  const draftAs = await tool('competency_create_assessment', { employeeEmail: 'aisha.khan@acme.com', period: '2027-H1' });
  const delDraft = await tool('competency_delete_assessment', { assessmentId: draftAs.data?.id });
  check('draft assessment can be deleted', delDraft.data?.deleted === true, delDraft.text);
  const CCODE = `SMK-${TS.toUpperCase()}`;
  const newComp = await tool('competency_create_competency', { code: CCODE, name: 'Smoke competency', category: 'technical', jobFamily: 'all', targetLevel: 3, weight: 1, courseCodes: ['EMP-301'] });
  check('create competency with recommended course code', newComp.isError === false && newComp.data?.courseCodes?.[0] === 'EMP-301', newComp.text?.slice(0, 200));
  const badCourse = await tool('competency_create_competency', { code: `${CCODE}-X`, name: 'Bad course', courseCodes: ['NOPE-999'] });
  check('unknown recommended course code rejected', badCourse.isError === true, badCourse.text);
  const updComp = await tool('competency_update_competency', { competency: CCODE, status: 'archived', targetLevel: 4 });
  check('update competency target level and archive', updComp.data?.status === 'archived' && updComp.data?.targetLevel === 4, updComp.text?.slice(0, 200));


  // ── IT device registry & provisioning ───────────────────────
  console.log('\nIT device registry & provisioning');
  const dSum = await tool('devices_summary', {});
  check('devices_summary: inventory, ticket pipeline and quota rules', dSum.data?.assets?.total === 63 && dSum.data?.assets?.assigned === 44 && dSum.data?.assets?.reserved === 1 && dSum.data?.assets?.inStock === 14 && dSum.data?.assets?.maintenance === 3 && dSum.data?.assets?.retired === 1 && dSum.data?.tickets?.total === 22 && dSum.data?.tickets?.active === 5 && dSum.data?.tickets?.byStatus?.closed === 16 && dSum.data?.tickets?.byStatus?.cancelled === 1 && dSum.data?.employees?.withDevices === 16 && dSum.data?.quotaRules?.length === 4, dSum.text?.slice(0, 300));
  const dMonStock = await tool('devices_list_assets', { deviceType: 'Monitor', status: 'in_stock' });
  check('devices_list_assets accepts friendly device type + filters status', dMonStock.data?.length === 6 && dMonStock.data.every((a) => a.deviceType === 'monitor' && a.status === 'in_stock' && a.deviceTypeLabel === 'Monitor'), `got ${dMonStock.data?.length}`);
  const dPc = await tool('devices_get_asset', { asset: 'ACME-PC-0002' });
  check('devices_get_asset returns holder + provisioning ticket history', dPc.data?.holderEmail === 'priya.sharma@acme.com' && dPc.data?.holderName === 'Priya Sharma' && dPc.data?.status === 'assigned' && dPc.data?.ticketHistory?.length === 1 && dPc.data.ticketHistory[0].ticketStatus === 'closed', dPc.text?.slice(0, 220));
  const priyaDev = await tool('devices_employee_profile', { email: 'priya.sharma@acme.com' });
  const pMonRow = priyaDev.data?.quota?.devices?.find((d) => d.deviceType === 'monitor');
  check('Priya profile: ThinClient bonus grants 3 monitors (3/3 held)', priyaDev.data?.quota?.monitorLimit === 3 && priyaDev.data?.quota?.thinClientBonus === 1 && pMonRow?.assigned === 3 && pMonRow?.limit === 3 && priyaDev.data?.devices?.length === 6 && priyaDev.data?.tickets?.length === 1, priyaDev.text?.slice(0, 240));
  const ethanDev = await tool('devices_employee_profile', { email: 'ethan.wright@acme.com' });
  const ethLap = ethanDev.data?.quota?.devices?.find((d) => d.deviceType === 'laptop');
  check('Ethan profile reflects pending ticket request in quota (no devices held yet)', ethanDev.data?.quota?.totalHeld === 0 && ethanDev.data?.quota?.totalPending === 2 && ethLap?.pending === 1 && ethanDev.data?.tickets?.[0]?.status === 'created', ethanDev.text?.slice(0, 220));

  // Inventory management
  const regMon = await tool('devices_register_asset', { deviceType: 'monitor', brand: 'Dell', model: 'P2425H', serialNumber: `SN-SMOKE-${TS}`, location: 'Smoke store' });
  check('devices_register_asset auto-generates asset code and starts in stock', regMon.isError === false && regMon.data?.assetCode === 'ACME-MN-0030' && regMon.data?.status === 'in_stock' && regMon.data?.deviceTypeLabel === 'Monitor', regMon.text?.slice(0, 220));
  const dupSerial = await tool('devices_register_asset', { deviceType: 'monitor', serialNumber: `sn-smoke-${TS}` });
  check('duplicate serial number rejected', dupSerial.isError === true, dupSerial.text);
  const badType = await tool('devices_register_asset', { deviceType: 'printer', serialNumber: `SN-BAD-${TS}` });
  check('invalid device type rejected', badType.isError === true && /device type/i.test(badType.text), badType.text);
  const updAsset = await tool('devices_update_asset', { asset: regMon.data.assetCode, location: 'Main store', notes: 'Ready to issue', status: 'maintenance' });
  check('devices_update_asset updates fields and status while in stock/maintenance', updAsset.data?.location === 'Main store' && updAsset.data?.notes === 'Ready to issue' && updAsset.data?.status === 'maintenance', updAsset.text?.slice(0, 200));
  const retAsset = await tool('devices_retire_asset', { asset: regMon.data.assetCode, note: 'Smoke retire', actor: 'david.okafor@acme.com' });
  check('devices_retire_asset retires asset', retAsset.data?.status === 'retired' && Boolean(retAsset.data?.retiredAt), retAsset.text?.slice(0, 160));
  const delAsset = await tool('devices_delete_asset', { asset: regMon.data.assetCode });
  check('device asset without ticket history can be deleted', delAsset.data?.deleted === true, delAsset.text);
  const delHistory = await tool('devices_delete_asset', { asset: 'ACME-LT-0001' });
  check('assigned asset with ticket history cannot be deleted (409)', delHistory.isError === true && /held or assigned|ticket record/i.test(delHistory.text), delHistory.text);
  const lucasReserved = await tool('devices_list_assets', { holder: 'lucas.meyer@acme.com', status: 'reserved' });
  const lucasResCode = lucasReserved.data?.[0]?.assetCode;
  check('Lucas has one reserved monitor awaiting handover', lucasReserved.data?.length === 1 && lucasReserved.data[0].deviceType === 'monitor', JSON.stringify(lucasReserved.data));
  const retireReserved = await tool('devices_retire_asset', { asset: lucasResCode });
  check('reserved asset cannot be retired or status-changed manually', retireReserved.isError === true && /reserved/i.test(retireReserved.text), retireReserved.text);
  const updReserved = await tool('devices_update_asset', { asset: lucasResCode, status: 'maintenance' });
  check('reserved asset status update rejected (409)', updReserved.isError === true && /provisioning ticket/i.test(updReserved.text), updReserved.text);

  // Quota failure: Marcus already holds 2 monitors and no ThinClient → 3rd monitor rejected
  const tQuota = await tool('devices_create_ticket', { employeeEmail: 'marcus.johnson@acme.com', items: [{ deviceType: 'monitor', quantity: 1 }], reason: 'Third monitor request', actor: 'marcus.johnson@acme.com' });
  check('devices_create_ticket creates PRV ticket and sends email', /^PRV-\d{4}-\d{4}$/.test(tQuota.data?.ticketNo || '') && tQuota.data?.status === 'created' && tQuota.data?.notifications?.length === 1, tQuota.text?.slice(0, 220));
  const tQuotaCheck = await tool('devices_check_ticket', { ticket: tQuota.data.id, actor: 'david.okafor@acme.com' });
  check('check rejects 3rd monitor without ThinClient (quota) and explains bonus', tQuotaCheck.isError === true && /Monitor quota exceeded/.test(tQuotaCheck.text) && /ThinClient adds \+1/.test(tQuotaCheck.text), tQuotaCheck.text);
  const tQuotaAfter = await tool('devices_get_ticket', { ticket: tQuota.data.ticketNo });
  check('failed check keeps ticket created, records check_failed event', tQuotaAfter.data?.status === 'created' && tQuotaAfter.data?.events?.some((e) => e.action === 'check_failed'), tQuotaAfter.text?.slice(0, 220));
  const tQuotaCancel = await tool('devices_cancel_ticket', { ticket: tQuota.data.id, actor: 'marcus.johnson@acme.com', reason: 'Not needed' });
  check('cancelling a created ticket works and sends cancellation email', tQuotaCancel.data?.status === 'cancelled' && tQuotaCancel.data?.cancelReason === 'Not needed' && tQuotaCancel.data?.notifications?.length === 2, tQuotaCancel.text?.slice(0, 220));

  // Stock failure: only 1 ThinClient in stock, held by Yuki's approved ticket
  const tStock = await tool('devices_create_ticket', { employeeEmail: 'marcus.johnson@acme.com', items: [{ deviceType: 'thinclient', quantity: 1 }], reason: 'Thin client test', actor: 'marcus.johnson@acme.com' });
  const tStockCheck = await tool('devices_check_ticket', { ticket: tStock.data.id });
  check('check rejects ThinClient when stock held by another checked/approved ticket', tStockCheck.isError === true && /Insufficient stock for ThinClient/.test(tStockCheck.text) && /held by other pending tickets/.test(tStockCheck.text), tStockCheck.text);
  await tool('devices_cancel_ticket', { ticket: tStock.data.id, reason: 'Stock test done' });

  // Full workflow for James (no devices): laptop + monitor
  const tJames = await tool('devices_create_ticket', { employeeEmail: 'james.wilson@acme.com', items: [{ deviceType: 'laptop', quantity: 1 }, { deviceType: 'monitor', quantity: 1 }], reason: 'Smoke sales workstation', actor: 'james.wilson@acme.com' });
  const jTicketNo = tJames.data.ticketNo;
  const earlyApprove = await tool('devices_approve_ticket', { ticket: tJames.data.id });
  check('approve before check rejected (409)', earlyApprove.isError === true, earlyApprove.text);
  const jCheck = await tool('devices_check_ticket', { ticket: tJames.data.id, actor: 'david.okafor@acme.com' });
  check('check passes: stock and quota checks recorded', jCheck.data?.status === 'checked' && jCheck.data?.checkResult?.ok === true && jCheck.data?.checkResult?.stock?.length === 2 && jCheck.data?.checkResult?.quota?.length === 2, jCheck.text?.slice(0, 260));
  const jApprove = await tool('devices_approve_ticket', { ticket: tJames.data.id, note: 'Approved for sales', actor: 'david.okafor@acme.com' });
  check('approve moves ticket checked → approved with note', jApprove.data?.status === 'approved' && jApprove.data?.approvalNote === 'Approved for sales' && jApprove.data?.approvedByName === 'David Okafor');
  const jAssign = await tool('devices_assign_assets', { ticket: tJames.data.id, actor: 'david.okafor@acme.com' });
  const jCodes = (jAssign.data?.assignedAssets || []).map((a) => a.assetCode);
  check('assign binds asset codes to James account (reserved)', jAssign.data?.status === 'assigned' && jAssign.data?.assignedAssets?.length === 2 && jAssign.data.assignedAssets.every((a) => a.active && a.assetStatus === 'reserved') && jAssign.data.assignedAssets.some((a) => a.deviceType === 'laptop') && jAssign.data.assignedAssets.some((a) => a.deviceType === 'monitor'), jAssign.text?.slice(0, 240));
  const jProvision = await tool('devices_provision_ticket', { ticket: tJames.data.id, actor: 'david.okafor@acme.com' });
  check('provision hands over devices (assets assigned, ticket provisioned)', jProvision.data?.status === 'provisioned' && jProvision.data?.assignedAssets?.every((a) => a.assetStatus === 'assigned'), jProvision.text?.slice(0, 200));
  const jClose = await tool('devices_close_ticket', { ticket: jTicketNo, note: 'Handed over at IT desk', actor: 'david.okafor@acme.com' });
  check('close completes ticket with 6 email notifications', jClose.data?.status === 'closed' && jClose.data?.notifications?.length === 6 && jClose.data?.events?.filter((e) => e.action === 'email_sent').length === 6, jClose.text?.slice(0, 240));
  const jMail = await tool('mail_list_messages', { mailbox: 'james.wilson@acme.com', folder: 'inbox', q: jTicketNo, limit: 20 });
  check('all 6 workflow emails delivered to employee mailbox', jMail.data?.messages?.length === 6 && jMail.data.messages.every((m) => (m.from?.email || m.fromEmail) === 'david.okafor@acme.com' && m.subject.includes(jTicketNo)), `got ${jMail.data?.messages?.length}`);
  const jAsset = await tool('devices_get_asset', { asset: jCodes.find((c) => c.startsWith('ACME-LT-')) });
  check('assigned asset shows James as holder and closed ticket history', jAsset.data?.holderEmail === 'james.wilson@acme.com' && jAsset.data?.status === 'assigned' && Boolean(jAsset.data?.provisionedAt) && jAsset.data?.ticketHistory?.[0]?.ticketNo === jTicketNo && jAsset.data.ticketHistory[0].ticketStatus === 'closed', jAsset.text?.slice(0, 240));
  const jProfile = await tool('devices_employee_profile', { email: 'james.wilson@acme.com' });
  check('James profile after provisioning: laptop 1/1, monitor 1/2, no ThinClient', jProfile.data?.quota?.totalHeld === 2 && jProfile.data?.quota?.monitorLimit === 2 && jProfile.data?.devices?.length === 2 && jProfile.data?.quota?.devices?.find((d) => d.deviceType === 'monitor')?.assigned === 1 && jProfile.data?.tickets?.length === 1, jProfile.text?.slice(0, 220));
  const cancelClosed = await tool('devices_cancel_ticket', { ticket: tJames.data.id });
  check('closed ticket cannot be cancelled', cancelClosed.isError === true, cancelClosed.text);

  // ThinClient + 1 bonus monitor via Yuki's seeded approved ticket
  const yApproved = await tool('devices_list_tickets', { employee: 'yuki.tanaka@acme.com', status: 'approved' });
  const yTicketId = yApproved.data?.[0]?.id;
  check('Yuki has seeded approved ticket (ThinClient + monitor)', yApproved.data?.length === 1 && yApproved.data[0].items?.length === 2, JSON.stringify(yApproved.data?.map((t) => t.ticketNo)));
  const yAssign = await tool('devices_assign_assets', { ticket: yTicketId, actor: 'david.okafor@acme.com' });
  check('assign Yuki ThinClient + monitor', yAssign.data?.status === 'assigned' && yAssign.data?.assignedAssets?.length === 2 && yAssign.data.assignedAssets.some((a) => a.deviceType === 'thinclient') && yAssign.data.assignedAssets.some((a) => a.deviceType === 'monitor'), yAssign.text?.slice(0, 200));
  const yProf = await tool('devices_employee_profile', { email: 'yuki.tanaka@acme.com' });
  check('ThinClient bonus active: Yuki monitor limit 3 (1 assigned + 1 reserved = 2 held)', yProf.data?.quota?.monitorLimit === 3 && yProf.data?.quota?.thinClientBonus === 1 && yProf.data?.quota?.devices?.find((d) => d.deviceType === 'monitor')?.reserved === 1 && yProf.data?.quota?.devices?.find((d) => d.deviceType === 'thinclient')?.reserved === 1, yProf.text?.slice(0, 240));
  const tYukiMon = await tool('devices_create_ticket', { employeeEmail: 'yuki.tanaka@acme.com', items: [{ deviceType: 'monitor', quantity: 1 }], reason: 'Third monitor via ThinClient bonus', actor: 'yuki.tanaka@acme.com' });
  const tYukiCheck = await tool('devices_check_ticket', { ticket: tYukiMon.data.id, actor: 'david.okafor@acme.com' });
  check('check allows 3rd monitor with ThinClient bonus (projected 3/3)', tYukiCheck.data?.status === 'checked' && tYukiCheck.data?.checkResult?.quota?.[0]?.projected === 3 && tYukiCheck.data?.checkResult?.quota?.[0]?.limit === 3, tYukiCheck.text?.slice(0, 220));
  await tool('devices_approve_ticket', { ticket: tYukiMon.data.id, actor: 'david.okafor@acme.com' });
  const yMonAssign = await tool('devices_assign_assets', { ticket: tYukiMon.data.id, actor: 'david.okafor@acme.com' });
  const yMonCode = yMonAssign.data?.assignedAssets?.find((a) => a.active)?.assetCode;
  check('assign reserves the 3rd monitor asset', yMonAssign.data?.status === 'assigned' && yMonAssign.data?.assignedAssets?.length === 1 && /^ACME-MN-/.test(yMonCode || ''), yMonAssign.text?.slice(0, 200));
  const yMonCancel = await tool('devices_cancel_ticket', { ticket: tYukiMon.data.id, actor: 'yuki.tanaka@acme.com', reason: 'Changed desk layout' });
  check('cancel after assign releases reserved asset and sends 5 emails', yMonCancel.data?.status === 'cancelled' && yMonCancel.data?.assignedAssets?.every((a) => a.releasedAt) && yMonCancel.data?.notifications?.length === 5, yMonCancel.text?.slice(0, 240));
  const released = await tool('devices_get_asset', { asset: yMonCode });
  check('released asset back in stock, unbound from employee, history keeps release time', released.data?.status === 'in_stock' && released.data?.holderEmail === null && released.data?.assignedAt === null && Boolean(released.data?.ticketHistory?.[0]?.releasedAt), released.text?.slice(0, 220));

  // ── REST API ────────────────────────────────────────────────
  console.log('\nREST API');
  const restEndpoints = [
    ['/api/users', (j) => Array.isArray(j) && j.length >= 15],
    ['/api/dashboard?email=alex.chen@acme.com', (j) => j?.mail && j?.calendar && j?.jira && j?.itsm && j?.crm && j?.training && j?.rooms && j?.competency && j?.devices],
    ['/api/mail/folders?mailbox=alex.chen@acme.com', (j) => Array.isArray(j) && j.length === 6],
    ['/api/mail/messages?mailbox=alex.chen@acme.com&folder=inbox', (j) => Array.isArray(j?.messages)],
    ['/api/jira/projects', (j) => Array.isArray(j) && j.length === 4],
    ['/api/jira/issues?project=OPS', (j) => Array.isArray(j?.issues) && j.issues.length > 0],
    ['/api/jira/issues/OPS-142', (j) => j?.key === 'OPS-142' && Array.isArray(j?.comments)],
    ['/api/sharepoint/sites', (j) => Array.isArray(j) && j.length === 4],
    ['/api/sharepoint/items?site=engineering', (j) => Array.isArray(j?.items) && j?.breadcrumbs],
    ['/api/calendar/events?email=alex.chen@acme.com', (j) => Array.isArray(j) && j.length > 0],
    ['/api/calendar/invitations?email=alex.chen@acme.com', (j) => Array.isArray(j)],
    ['/api/chat/channels?email=alex.chen@acme.com', (j) => Array.isArray(j) && j.length >= 7],
    ['/api/chat/channels/general/messages', (j) => Array.isArray(j?.messages) && j.messages.length > 0],
    ['/api/docs/spaces', (j) => Array.isArray(j) && j.length === 4],
    ['/api/docs/pages?space=ENG', (j) => Array.isArray(j) && j.length > 0],
    ['/api/itsm/summary', (j) => typeof j?.open === 'number'],
    ['/api/itsm/tickets?openOnly=1', (j) => Array.isArray(j?.tickets)],
    ['/api/people/employees', (j) => Array.isArray(j) && j.length >= 15],
    ['/api/people/time-off', (j) => Array.isArray(j) && j.length > 0],
    ['/api/crm/summary', (j) => j?.openPipeline && j?.byStage],
    ['/api/crm/opportunities?openOnly=1', (j) => Array.isArray(j) && j.length > 0],
    ['/api/identity/groups', (j) => Array.isArray(j) && j.length >= 9],
    ['/api/identity/apps', (j) => Array.isArray(j) && j.length === 10],
    ['/api/training/summary', (j) => j?.courses?.total === 8 && j?.classes?.total === 8],
    ['/api/training/courses?audience=ojt', (j) => Array.isArray(j) && j.length === 2],
    ['/api/training/classes', (j) => Array.isArray(j) && j.length === 8],
    ['/api/training/trainers', (j) => Array.isArray(j) && j.length === 9],
    ['/api/rooms/summary', (j) => j?.rooms?.total >= 9 && j?.today?.bookings >= 7],
    ['/api/rooms', (j) => Array.isArray(j) && j.length >= 9 && j.some((r) => r.name === 'Orchard') && j.some((r) => r.name === 'Marina' && r.closeTime === '11:00')],
    ['/api/rooms/bookings', (j) => Array.isArray(j) && j.length >= 7],
    ['/api/competency/summary', (j) => j?.competencies?.total === 14 && j?.assessments?.finalized >= 6],
    ['/api/competency/competencies', (j) => Array.isArray(j) && j.length === 14],
    ['/api/competency/assessments', (j) => Array.isArray(j) && j.length >= 11],
    ['/api/chat/updates?channel=general&email=alex.chen@acme.com&afterId=0&limit=1', (j) => Array.isArray(j?.messages) && typeof j?.cursor === 'number'],
    ['/api/chat/unread?email=alex.chen@acme.com', (j) => typeof j?.totalUnread === 'number' && Array.isArray(j?.channels)],
    ['/api/telegram/summary', (j) => j?.bots?.active >= 3 && j?.chats?.total >= 4 && Array.isArray(j?.recentChats)],
    ['/api/telegram/bots', (j) => Array.isArray(j) && j.length >= 4 && j.every((b) => typeof b.token === 'string')],
    ['/api/telegram/chats?email=alex.chen@acme.com', (j) => Array.isArray(j) && j.length >= 1],
    ['/api/telegram/chats/700000101/messages?email=alex.chen@acme.com', (j) => Array.isArray(j?.messages) && j.messages.length >= 3],
    ['/api/devices/summary', (j) => j?.assets?.total >= 60 && j?.tickets?.total >= 22 && j?.quotaRules?.length === 4],
    ['/api/devices/assets', (j) => Array.isArray(j) && j.length >= 60],
    ['/api/devices/assets/ACME-LT-0001', (j) => j?.assetCode === 'ACME-LT-0001' && j?.holderEmail === 'alex.chen@acme.com' && Array.isArray(j?.ticketHistory)],
    ['/api/devices/tickets', (j) => Array.isArray(j) && j.length >= 22],
    ['/api/devices/employees/priya.sharma@acme.com/profile', (j) => j?.employee?.email === 'priya.sharma@acme.com' && j?.quota?.monitorLimit === 3],
  ];
  for (const [p, validate] of restEndpoints) {
    const res = await http('GET', p);
    check(`GET ${p}`, res.status === 200 && validate(res.json), `status ${res.status}`);
  }
  const badReq = await http('POST', '/api/mail/messages', { from: 'alex.chen@acme.com', subject: 'No recipients' });
  check('REST validation error → 400 with message', badReq.status === 400 && typeof badReq.json?.error === 'string');
  const notFound = await http('GET', '/api/jira/issues/NOPE-999');
  check('REST unknown resource → 404', notFound.status === 404);

  // ── UI routes ───────────────────────────────────────────────
  console.log('\nUI routes');
  const routes = ['/', '/mail', '/jira', '/sharepoint', '/calendar', '/rooms', '/slack', '/telegram', '/confluence', '/servicenow', '/workday', '/devices', '/training', '/competency', '/salesforce', '/identity', '/mcp', '/api-keys'];
  for (const r of routes) {
    const res = await fetch(`${BASE}${r}`);
    const html = await res.text();
    check(`GET ${r} renders HTML`, res.status === 200 && html.includes('<html') && html.length > 2000, `status ${res.status}, length ${html.length}`);
  }
  const evs = await http('GET', '/api/calendar/events?email=alex.chen@acme.com&includeCancelled=1');
  const online = evs.json?.find((e) => e.meetingCode);
  if (online) {
    const res = await fetch(`${BASE}/teams/${online.meetingCode}`);
    const html = await res.text();
    check(`GET /teams/${online.meetingCode} renders meeting lobby`, res.status === 200 && html.includes('<html'));
  }

  // ── API key management ──────────────────────────────────────
  console.log('\nAPI key management');
  const keyList = await http('GET', '/api/keys');
  check('GET /api/keys lists seeded keys without hashes', keyList.status === 200 && keyList.json?.keys?.length >= 5 && keyList.json.keys.every((k) => !('keyHash' in k) && !('key_hash' in k) && typeof k.prefix === 'string'));
  check('seeded keys expose active/revoked/expired states', ['active', 'revoked', 'expired'].every((st) => keyList.json.keys.some((k) => k.effectiveStatus === st)));
  const createdKey = await http('POST', '/api/keys', { name: `[smoke ${TS}] Jira-only bot`, description: 'Smoke test key', ownerEmail: 'diego.morales@acme.com', scopes: ['jira:read', 'jira:write'] });
  const newKey = createdKey.json?.rawKey;
  const newId = createdKey.json?.key?.id;
  check('POST /api/keys creates key and returns raw key once', createdKey.status === 201 && /^acme_live_[0-9a-f]{40}$/.test(newKey || '') && createdKey.json.key.ownerEmail === 'diego.morales@acme.com' && !('rawKey' in createdKey.json.key), createdKey.text?.slice(0, 200));
  const createdMe = await http('GET', '/api/auth/me', undefined, { key: newKey });
  check('new key authenticates with only its scopes', createdMe.status === 200 && createdMe.json.scopes.join(',') === 'jira:read,jira:write' && createdMe.json.owner.email === 'diego.morales@acme.com');
  const newJira = await http('GET', '/api/jira/issues?limit=1', undefined, { key: newKey });
  check('new key: allowed system works via REST', newJira.status === 200);
  const newMail = await http('GET', '/api/mail/folders', undefined, { key: newKey });
  check('new key: other systems forbidden → 403 mail:read', newMail.status === 403 && newMail.json?.requiredScope === 'mail:read');
  currentKey = newKey;
  const newTools = await rpc('tools/list');
  check('new key: MCP tools/list contains exactly the 12 Jira tools', (newTools.result?.tools || []).length === 12 && newTools.result.tools.every((t) => t.name.startsWith('jira_')));
  const newCreate = await tool('jira_create_issue', { project: 'ENG', summary: `[smoke ${TS}] Created by scoped key` });
  check('new key: jira write allowed and reporter defaults to key owner (Diego)', newCreate.isError === false && newCreate.data?.reporterEmail === 'diego.morales@acme.com', newCreate.text?.slice(0, 150));
  if (newCreate.data?.key) await tool('jira_delete_issue', { key: newCreate.data.key });
  currentKey = FULL_KEY;
  const revokedRes = await http('DELETE', `/api/keys/${newId}`);
  check('DELETE /api/keys/:id revokes the key', revokedRes.status === 200 && revokedRes.json?.status === 'revoked' && Boolean(revokedRes.json?.revokedAt));
  const afterRevoke = await http('GET', '/api/auth/me', undefined, { key: newKey });
  check('revoked key is rejected immediately → 401 key_revoked', afterRevoke.status === 401 && afterRevoke.json?.code === 'key_revoked');
  const badScope = await http('POST', '/api/keys', { name: 'bad scope', scopes: ['jira:admin'] });
  check('invalid scope rejected → 400', badScope.status === 400 && /Invalid scope/.test(badScope.json?.error || ''));
  const pastExpiry = await http('POST', '/api/keys', { name: 'past expiry', scopes: ['jira:read'], expiresAt: '2020-01-01T00:00:00Z' });
  check('expiresAt in the past rejected → 400', pastExpiry.status === 400);
  const wildcardKey = await http('POST', '/api/keys', { name: `[smoke ${TS}] Jira wildcard`, ownerEmail: 'diego.morales@acme.com', scopes: ['jira:*'] });
  check('system wildcard scope (jira:*) accepted', wildcardKey.status === 201);
  if (wildcardKey.json?.key?.id) await http('DELETE', `/api/keys/${wildcardKey.json.key.id}`);

  // ── stdio bridge ────────────────────────────────────────────
  console.log('\nstdio bridge');
  const bridgePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'stdio-bridge.mjs');
  // 5a) bridge without a key must surface the HTTP 401 as a JSON-RPC error
  await new Promise((resolve) => {
    const env = { ...process.env, MCP_URL: MCP };
    delete env.MCP_API_KEY;
    const child = spawn(process.execPath, [bridgePath], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); check('stdio bridge without key returns JSON-RPC error', false, 'timeout'); resolve(); }, 10000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString();
      const line = out.split('\n').find((l) => l.trim());
      if (line) {
        clearTimeout(timer);
        try {
          const r = JSON.parse(line);
          check('stdio bridge without key → JSON-RPC error -32001 (Unauthorized)', r.error?.code === -32001 && /missing API key|Unauthorized/i.test(r.error?.message || ''), line.slice(0, 200));
        } catch (e) { check('stdio bridge without key returns JSON-RPC error', false, line.slice(0, 200)); }
        child.kill();
        resolve();
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n');
  });
  // 5b) bridge with MCP_API_KEY works end to end
  await new Promise((resolve) => {
    const child = spawn(process.execPath, [bridgePath], { env: { ...process.env, MCP_URL: MCP, MCP_API_KEY: FULL_KEY }, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    const responses = [];
    const timer = setTimeout(() => { child.kill(); check('stdio bridge responds within 10s', false, 'timeout'); resolve(); }, 10000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
      if (responses.length >= 2) {
        clearTimeout(timer);
        const byId = Object.fromEntries(responses.map((r) => [r.id, r]));
        check('stdio bridge: initialize', byId[1]?.result?.serverInfo?.name === 'acme-enterprise-mock');
        check('stdio bridge: tools/list', byId[2]?.result?.tools?.length >= 204);
        child.kill();
        resolve();
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bridge-smoke', version: '1' } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  });

  // ── Summary ─────────────────────────────────────────────────
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${'─'.repeat(60)}\n${failed.length ? '✗ FAILED' : '✓ PASSED'}: ${passed}/${results.length} checks passed`);
  if (failed.length) {
    console.log('\nFailures:');
    for (const f of failed) console.log(`  ✗ ${f.name} — ${f.detail}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\nSmoke test crashed:', err);
  process.exit(1);
});
