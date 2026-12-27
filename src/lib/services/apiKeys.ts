import { query, one } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap, getUser } from './directory';
import { generateApiKey, hashApiKey } from '../auth/crypto';
import type { AuthContext } from '../auth/context';

export const SCOPE_SYSTEMS = ['workspace', 'directory', 'mail', 'jira', 'sharepoint', 'calendar', 'teams', 'chat', 'docs', 'itsm', 'people', 'crm', 'identity', 'training', 'rooms', 'competency', 'devices', 'telegram'] as const;

export const SCOPE_META: { system: string; label: string; description: string }[] = [
  { system: 'workspace', label: 'Workspace', description: 'Daily digest and cross-system search' },
  { system: 'directory', label: 'Directory', description: 'Employee directory and user lookup' },
  { system: 'mail', label: 'Mail', description: 'Mailbox: folders, messages, sending, drafts' },
  { system: 'jira', label: 'Jira', description: 'Projects, sprints, issues, comments' },
  { system: 'sharepoint', label: 'SharePoint', description: 'Sites, files, versions, sharing' },
  { system: 'calendar', label: 'Calendar', description: 'Events, invitations, RSVP, availability' },
  { system: 'teams', label: 'Teams', description: 'Teams meeting chat' },
  { system: 'chat', label: 'Slack', description: 'Channels, threads, direct messages' },
  { system: 'docs', label: 'Confluence', description: 'Spaces, pages, comments, versions' },
  { system: 'itsm', label: 'ServiceNow', description: 'Incidents, requests, changes' },
  { system: 'people', label: 'Workday', description: 'Employees and time off' },
  { system: 'crm', label: 'Salesforce', description: 'Accounts, contacts, leads, opportunities, activities' },
  { system: 'identity', label: 'Okta', description: 'Users, groups, SSO apps, audit events' },
  { system: 'training', label: 'Training', description: 'Courses, exams, classes, trainers, enrollments, results' },
  { system: 'rooms', label: 'Rooms', description: 'Meeting rooms and 30-minute block bookings' },
  { system: 'competency', label: 'Competency', description: 'Competency framework and employee assessments' },
  { system: 'devices', label: 'Devices', description: 'Employee device registry, quotas and provisioning tickets' },
  { system: 'telegram', label: 'Telegram', description: 'Mock Telegram bots, chats, messages and updates' },
];

/** Every scope that can be granted (plus wildcards "*" and "<system>:*" and the "admin" scope). */
export const ALL_SCOPES: string[] = [
  ...SCOPE_SYSTEMS.flatMap((s) => [`${s}:read`, `${s}:write`]),
  'admin',
];
export const READ_SCOPES: string[] = SCOPE_SYSTEMS.map((s) => `${s}:read`);

const VALID_SCOPE_SET = new Set<string>([...ALL_SCOPES, '*', ...SCOPE_SYSTEMS.map((s) => `${s}:*`)]);

export function normalizeScopes(input: unknown): string[] {
  if (input === undefined || input === null) return ['*'];
  const arr = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',').map((s) => s.trim()) : null;
  if (!arr) badRequest('scopes must be an array of scope strings (e.g. ["jira:read","jira:write"])');
  const out: string[] = [];
  for (const raw of arr) {
    const scope = String(raw).trim().toLowerCase();
    if (!scope) continue;
    if (!VALID_SCOPE_SET.has(scope)) badRequest(`Invalid scope "${raw}". Valid scopes: ${ALL_SCOPES.join(', ')}, "*", or "<system>:*".`);
    if (!out.includes(scope)) out.push(scope);
  }
  if (!out.length) badRequest('At least one scope is required');
  return out;
}

const KEY_COLS = `k.id, k.name, k.description, k.prefix, k.owner_email AS "ownerEmail", k.scopes, k.status,
  k.created_at AS "createdAt", k.last_used_at AS "lastUsedAt", k.expires_at AS "expiresAt", k.revoked_at AS "revokedAt",
  k.request_count AS "requestCount"`;

function shapeKey(row: any) {
  const expired = Boolean(row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now());
  return {
    ...row,
    requestCount: Number(row.requestCount || 0),
    expired,
    effectiveStatus: row.status === 'revoked' ? 'revoked' : expired ? 'expired' : 'active',
    maskedKey: `${row.prefix}…`,
  };
}

export async function listApiKeys() {
  const rows = await query<any>(`SELECT ${KEY_COLS} FROM api_keys k ORDER BY k.id`);
  const people = await userMap(rows.map((r) => r.ownerEmail));
  return rows.map((r) => ({ ...shapeKey(r), ownerName: people[r.ownerEmail]?.name || r.ownerEmail, ownerJobTitle: people[r.ownerEmail]?.jobTitle || null }));
}

export async function getApiKey(id: number) {
  const row = await one<any>(`SELECT ${KEY_COLS} FROM api_keys k WHERE k.id = $1`, [id]);
  if (!row) notFound(`API key ${id}`);
  return shapeKey(row);
}

export async function createApiKey(input: { name: string; description?: string; ownerEmail?: string; scopes?: unknown; expiresAt?: string | null }) {
  const name = (input.name || '').trim();
  if (!name) badRequest('name is required');
  if (name.length > 120) badRequest('name is too long (max 120 chars)');
  const owner = await requireUser(input.ownerEmail);
  const scopes = normalizeScopes(input.scopes);
  let expiresAt: string | null = null;
  if (input.expiresAt) {
    const d = new Date(input.expiresAt);
    if (isNaN(d.getTime())) badRequest('expiresAt must be a valid ISO 8601 date-time');
    if (d.getTime() <= Date.now()) badRequest('expiresAt must be in the future');
    expiresAt = d.toISOString();
  }
  const { raw, prefix, hash } = generateApiKey();
  const row = await one<any>(
    `INSERT INTO api_keys (name, description, prefix, key_hash, owner_email, scopes, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING ${KEY_COLS.replace(/k\./g, '')}`,
    [name, input.description || '', prefix, hash, owner.email, JSON.stringify(scopes), expiresAt],
  );
  return { key: { ...shapeKey(row), ownerName: owner.name, ownerJobTitle: owner.jobTitle }, rawKey: raw };
}

export async function revokeApiKey(id: number) {
  const existing = await one<any>(`SELECT id, status FROM api_keys WHERE id = $1`, [id]);
  if (!existing) notFound(`API key ${id}`);
  if (existing.status === 'revoked') return getApiKey(id);
  await query(`UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = $1`, [id]);
  return getApiKey(id);
}

/** Verify a raw key for authentication and record usage. */
export async function verifyApiKey(raw: string, via: AuthContext['via']): Promise<{ ok: true; auth: AuthContext } | { ok: false; code: string; message: string }> {
  if (!raw || raw.length < 8) return { ok: false, code: 'invalid_key', message: 'Unauthorized: invalid API key.' };
  const row = await one<any>(
    `UPDATE api_keys SET last_used_at = now(), request_count = request_count + 1
     WHERE key_hash = $1 RETURNING id, name, prefix, owner_email AS "ownerEmail", scopes, status, expires_at AS "expiresAt"`,
    [hashApiKey(raw)],
  );
  if (!row) return { ok: false, code: 'invalid_key', message: 'Unauthorized: invalid API key.' };
  if (row.status !== 'active') return { ok: false, code: 'key_revoked', message: 'Unauthorized: this API key has been revoked.' };
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) return { ok: false, code: 'key_expired', message: 'Unauthorized: this API key has expired.' };
  const scopes: string[] = Array.isArray(row.scopes) ? row.scopes : [];
  return { ok: true, auth: { keyId: row.id, keyName: row.name, prefix: row.prefix, ownerEmail: row.ownerEmail, scopes, via } };
}

/** Describe the authenticated key + its owner for GET /api/auth/me. */
export async function describeAuth(auth: AuthContext) {
  const key = await getApiKey(auth.keyId);
  const owner = await getUser(auth.ownerEmail);
  return {
    authenticated: true,
    via: auth.via,
    key: { ...key, scopes: auth.scopes },
    owner: owner ? { email: owner.email, name: owner.name, jobTitle: owner.jobTitle, department: owner.department, avatarColor: owner.avatarColor } : null,
    scopes: auth.scopes,
    scopeCatalog: SCOPE_META.map((s) => ({ ...s, read: `${s.system}:read`, write: `${s.system}:write` })),
  };
}

export { AppError };
