#!/usr/bin/env node
/**
 * End-to-end smoke test for the Acme Enterprise Mock Suite.
 * Exercises the MCP endpoint (all 13 tool groups, mutations included), the REST API,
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
  check('read-only key: tools/list filtered to read-only tools', roTools.length > 0 && roTools.every((t) => t.annotations.readOnlyHint === true) && !roTools.some((t) => t.name === 'mail_send_email'), `got ${roTools.length}`);
  const roRead = await tool('mail_list_messages', { folder: 'inbox', limit: 1 });
  check('read-only key: read tool allowed', roRead.isError === false);
  const roWrite = await tool('mail_send_email', { to: ['priya.sharma@acme.com'], subject: 'x', body: 'x' });
  check('read-only key: write tool → isError Forbidden (mail:write)', roWrite.isError === true && /lacks required scope "mail:write"/.test(roWrite.text), roWrite.text);
  const roInit = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  check('initialize instructions include key name, owner and granted scopes', /Read-only analyst/.test(roInit.result.instructions) && /priya\.sharma@acme\.com/.test(roInit.result.instructions) && /Granted scopes:/.test(roInit.result.instructions));
  const roMe = await http('GET', '/api/auth/me');
  check('read-only key: owner is Priya and becomes the default actor', roMe.json?.owner?.email === 'priya.sharma@acme.com' && roMe.json?.scopes?.length === 13);
  const roDigest = await tool('workspace_digest', {});
  check('read-only key: default actor for tools = key owner (Priya)', roDigest.isError === false && roDigest.data?.user?.email === 'priya.sharma@acme.com', roDigest.text?.slice(0, 140));
  const roMail = await tool('mail_list_folders', {});
  check('read-only key: mailbox defaults to key owner (Priya)', roMail.isError === false && Array.isArray(roMail.data));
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
  check('tools/list returns >= 110 tools', tools.length >= 110, `got ${tools.length}`);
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
  check('people_list_employees filters by department', emps.data?.length === 4 && emps.data.some((e) => e.email === 'priya.sharma@acme.com') && !emps.data.some((e) => e.department !== 'Engineering'), `got ${emps.data?.length}`);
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

  // ── REST API ────────────────────────────────────────────────
  console.log('\nREST API');
  const restEndpoints = [
    ['/api/users', (j) => Array.isArray(j) && j.length >= 15],
    ['/api/dashboard?email=alex.chen@acme.com', (j) => j?.mail && j?.calendar && j?.jira && j?.itsm && j?.crm],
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
  const routes = ['/', '/mail', '/jira', '/sharepoint', '/calendar', '/slack', '/confluence', '/servicenow', '/workday', '/salesforce', '/identity', '/mcp', '/api-keys'];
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
        check('stdio bridge: tools/list', byId[2]?.result?.tools?.length >= 110);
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
