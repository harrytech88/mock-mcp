import { randomUUID } from 'node:crypto';
import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

export const TICKET_TYPES = ['incident', 'request', 'change'] as const;
export const TICKET_STATES = ['New', 'In Progress', 'On Hold', 'Resolved', 'Closed', 'Canceled'] as const;
export const TICKET_PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
const PREFIX: Record<string, string> = { incident: 'INC', request: 'REQ', change: 'CHG' };
const SLA_HOURS: Record<string, number> = { P1: 4, P2: 8, P3: 24, P4: 72 };

const COLS = `t.id, t.number, t.type, t.short_description AS "shortDescription", t.description, t.category, t.priority,
  t.impact, t.urgency, t.state, t.requester_email AS "requesterEmail", t.assignee_email AS "assigneeEmail",
  t.assignment_group AS "assignmentGroup", t.created_at AS "createdAt", t.updated_at AS "updatedAt",
  t.resolved_at AS "resolvedAt", t.sla_due_at AS "slaDueAt", t.resolution_notes AS "resolutionNotes",
  (t.state NOT IN ('Resolved','Closed','Canceled') AND t.sla_due_at < now()) AS "slaBreached"`;

function checkType(v: string): string {
  const t = String(v || '').toLowerCase();
  if (!TICKET_TYPES.includes(t as any)) badRequest(`type must be one of: ${TICKET_TYPES.join(', ')}`);
  return t;
}
function checkPriority(v: string): string {
  const p = String(v || '').toUpperCase();
  if (!TICKET_PRIORITIES.includes(p as any)) badRequest(`priority must be one of: ${TICKET_PRIORITIES.join(', ')}`);
  return p;
}
function checkState(v: string): string {
  const match = TICKET_STATES.find((s) => s.toLowerCase() === String(v).toLowerCase());
  if (!match) badRequest(`state must be one of: ${TICKET_STATES.join(', ')}`);
  return match;
}

async function shape(rows: any[]) {
  const emails = new Set<string>();
  for (const r of rows) {
    if (r.requesterEmail) emails.add(r.requesterEmail);
    if (r.assigneeEmail) emails.add(r.assigneeEmail);
  }
  const people = await userMap([...emails]);
  return rows.map((r) => ({
    ...r,
    requester: r.requesterEmail ? { email: r.requesterEmail, name: people[r.requesterEmail]?.name || r.requesterEmail } : null,
    assignee: r.assigneeEmail ? { email: r.assigneeEmail, name: people[r.assigneeEmail]?.name || r.assigneeEmail } : null,
  }));
}

export async function listGroups() {
  return query<any>(
    `SELECT g.id, g.name, g.description, g.email, g.manager_email AS "managerEmail",
       (SELECT count(*)::int FROM itsm_tickets t WHERE t.assignment_group = g.name AND t.state NOT IN ('Resolved','Closed','Canceled')) AS "openTickets"
     FROM itsm_groups g ORDER BY g.name`,
  );
}

export async function listTickets(opts: {
  type?: string;
  state?: string;
  priority?: string;
  assignee?: string;
  requester?: string;
  group?: string;
  q?: string;
  openOnly?: boolean;
  limit?: number;
  offset?: number;
} = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.type) {
    params.push(checkType(opts.type));
    where.push(`t.type = $${params.length}`);
  }
  if (opts.state) {
    const states = String(opts.state).split(',').map((s) => checkState(s.trim()));
    params.push(states);
    where.push(`t.state = ANY($${params.length})`);
  }
  if (opts.openOnly) where.push(`t.state NOT IN ('Resolved','Closed','Canceled')`);
  if (opts.priority) {
    params.push(checkPriority(opts.priority));
    where.push(`t.priority = $${params.length}`);
  }
  if (opts.assignee) {
    params.push(opts.assignee);
    where.push(`lower(t.assignee_email) = lower($${params.length})`);
  }
  if (opts.requester) {
    params.push(opts.requester);
    where.push(`lower(t.requester_email) = lower($${params.length})`);
  }
  if (opts.group) {
    params.push(opts.group);
    where.push(`t.assignment_group = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(t.number ILIKE $${params.length} OR t.short_description ILIKE $${params.length} OR t.description ILIKE $${params.length})`);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const totalRow = await one<{ total: number }>(`SELECT count(*)::int AS total FROM itsm_tickets t ${whereSql}`, params);
  params.push(limit, offset);
  const rows = await query<any>(
    `SELECT ${COLS} FROM itsm_tickets t ${whereSql}
     ORDER BY CASE t.state WHEN 'New' THEN 0 WHEN 'In Progress' THEN 1 WHEN 'On Hold' THEN 2 WHEN 'Resolved' THEN 3 ELSE 4 END,
       t.priority, t.updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { total: totalRow?.total ?? 0, limit, offset, tickets: await shape(rows) };
}

export async function getTicket(number: string) {
  const row = await one<any>(`SELECT ${COLS} FROM itsm_tickets t WHERE upper(t.number) = upper($1)`, [number]);
  if (!row) notFound(`Ticket "${number}"`);
  const [ticket] = await shape([row]);
  const comments = await query<any>(
    `SELECT id, ticket_number AS "ticketNumber", author_email AS "authorEmail", body, is_work_note AS "isWorkNote", created_at AS "createdAt"
     FROM itsm_comments WHERE upper(ticket_number) = upper($1) ORDER BY created_at ASC`,
    [number],
  );
  const people = await userMap(comments.map((c) => c.authorEmail).filter(Boolean));
  return { ...ticket, comments: comments.map((c) => ({ ...c, authorName: people[c.authorEmail]?.name || c.authorEmail })) };
}

export async function createTicket(input: {
  type?: string;
  shortDescription: string;
  description?: string;
  category?: string;
  priority?: string;
  impact?: string;
  urgency?: string;
  requesterEmail?: string;
  assigneeEmail?: string | null;
  assignmentGroup?: string | null;
  actor?: string;
}) {
  if (!input.shortDescription || !input.shortDescription.trim()) badRequest('shortDescription is required');
  const type = input.type ? checkType(input.type) : 'incident';
  const priority = input.priority ? checkPriority(input.priority) : 'P3';
  const requester = await requireUser(input.requesterEmail || input.actor);
  let assigneeEmail: string | null = null;
  if (input.assigneeEmail) assigneeEmail = (await requireUser(input.assigneeEmail)).email;
  let assignmentGroup: string | null = null;
  if (input.assignmentGroup) {
    const g = await one<{ name: string }>(`SELECT name FROM itsm_groups WHERE lower(name) = lower($1)`, [input.assignmentGroup]);
    if (!g) badRequest(`Unknown assignment group "${input.assignmentGroup}". See itsm_list_groups.`);
    assignmentGroup = g.name;
  }
  const slaDue = new Date(Date.now() + SLA_HOURS[priority] * 3600_000).toISOString();
  const temp = `tmp-${randomUUID()}`;
  const id = await tx(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO itsm_tickets (number, type, short_description, description, category, priority, impact, urgency, state, requester_email, assignee_email, assignment_group, sla_due_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'New',$9,$10,$11,$12) RETURNING id`,
      [temp, type, input.shortDescription.trim(), input.description || '', input.category || 'General', priority, input.impact || 'Moderate', input.urgency || 'Moderate', requester.email, assigneeEmail, assignmentGroup, slaDue],
    );
    const newId = ins.rows[0].id;
    const number = `${PREFIX[type]}${String(newId).padStart(7, '0')}`;
    await client.query(`UPDATE itsm_tickets SET number = $1 WHERE id = $2`, [number, newId]);
    return number;
  });
  return getTicket(id);
}

export async function updateTicket(
  number: string,
  patch: {
    actor?: string;
    shortDescription?: string;
    description?: string;
    category?: string;
    priority?: string;
    impact?: string;
    urgency?: string;
    state?: string;
    assigneeEmail?: string | null;
    assignmentGroup?: string | null;
    resolutionNotes?: string | null;
  },
) {
  const existing = await one<any>(`SELECT ${COLS} FROM itsm_tickets t WHERE upper(t.number) = upper($1)`, [number]);
  if (!existing) notFound(`Ticket "${number}"`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.shortDescription !== undefined) {
    if (!patch.shortDescription.trim()) badRequest('shortDescription cannot be empty');
    set('short_description', patch.shortDescription.trim());
  }
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.category !== undefined) set('category', patch.category);
  if (patch.priority !== undefined) {
    const p = checkPriority(patch.priority);
    set('priority', p);
    if (p !== existing.priority && ['New', 'In Progress', 'On Hold'].includes(existing.state)) {
      set('sla_due_at', new Date(Date.now() + SLA_HOURS[p] * 3600_000).toISOString());
    }
  }
  if (patch.impact !== undefined) set('impact', patch.impact);
  if (patch.urgency !== undefined) set('urgency', patch.urgency);
  if (patch.assigneeEmail !== undefined) {
    let v: string | null = null;
    if (patch.assigneeEmail) v = (await requireUser(patch.assigneeEmail)).email;
    set('assignee_email', v);
  }
  if (patch.assignmentGroup !== undefined) {
    let v: string | null = null;
    if (patch.assignmentGroup) {
      const g = await one<{ name: string }>(`SELECT name FROM itsm_groups WHERE lower(name) = lower($1)`, [patch.assignmentGroup]);
      if (!g) badRequest(`Unknown assignment group "${patch.assignmentGroup}"`);
      v = g.name;
    }
    set('assignment_group', v);
  }
  if (patch.resolutionNotes !== undefined) set('resolution_notes', patch.resolutionNotes);
  if (patch.state !== undefined) {
    const state = checkState(patch.state);
    set('state', state);
    if (state === 'Resolved' || state === 'Closed') {
      if (!existing.resolvedAt) set('resolved_at', new Date().toISOString());
    } else {
      set('resolved_at', null);
    }
  }
  if (!sets.length) return getTicket(existing.number);
  sets.push('updated_at = now()');
  params.push(existing.number);
  await query(`UPDATE itsm_tickets SET ${sets.join(', ')} WHERE number = $${params.length}`, params);
  return getTicket(existing.number);
}

export async function addTicketComment(number: string, body: string, author?: string, isWorkNote = false) {
  if (!body || !body.trim()) badRequest('Comment body is required');
  const ticket = await one<{ number: string }>(`SELECT number FROM itsm_tickets WHERE upper(number) = upper($1)`, [number]);
  if (!ticket) notFound(`Ticket "${number}"`);
  const user = await requireUser(author);
  const row = await one<any>(
    `INSERT INTO itsm_comments (ticket_number, author_email, body, is_work_note) VALUES ($1,$2,$3,$4)
     RETURNING id, ticket_number AS "ticketNumber", author_email AS "authorEmail", body, is_work_note AS "isWorkNote", created_at AS "createdAt"`,
    [ticket.number, user.email, body.trim(), Boolean(isWorkNote)],
  );
  await query(`UPDATE itsm_tickets SET updated_at = now() WHERE number = $1`, [ticket.number]);
  return { ...row, authorName: user.name };
}

export async function resolveTicket(number: string, resolutionNotes: string, actor?: string) {
  if (!resolutionNotes || !resolutionNotes.trim()) badRequest('resolutionNotes is required to resolve a ticket');
  const ticket = await updateTicket(number, { actor, state: 'Resolved', resolutionNotes: resolutionNotes.trim() });
  return ticket;
}

export async function summary() {
  const byState = await query<{ state: string; count: number }>(`SELECT state, count(*)::int AS count FROM itsm_tickets GROUP BY state`);
  const byPriority = await query<{ priority: string; count: number }>(`SELECT priority, count(*)::int AS count FROM itsm_tickets WHERE state NOT IN ('Resolved','Closed','Canceled') GROUP BY priority ORDER BY priority`);
  const byType = await query<{ type: string; count: number }>(`SELECT type, count(*)::int AS count FROM itsm_tickets WHERE state NOT IN ('Resolved','Closed','Canceled') GROUP BY type ORDER BY type`);
  const stats = await one<any>(
    `SELECT count(*) FILTER (WHERE state NOT IN ('Resolved','Closed','Canceled'))::int AS "open",
       count(*) FILTER (WHERE state NOT IN ('Resolved','Closed','Canceled') AND sla_due_at < now())::int AS "slaBreachedCount",
       count(*) FILTER (WHERE state = 'Resolved')::int AS "resolved",
       count(*) FILTER (WHERE resolved_at IS NOT NULL AND resolved_at >= now() - interval '7 days')::int AS "resolvedLast7Days",
       ${isSqlite()
         ? `round(avg((julianday(resolved_at) - julianday(created_at)) * 24.0) FILTER (WHERE resolved_at IS NOT NULL), 1) AS "avgResolutionHours"`
         : `round(avg(extract(epoch FROM (resolved_at - created_at)) / 3600.0) FILTER (WHERE resolved_at IS NOT NULL)::numeric, 1)::float8 AS "avgResolutionHours"`}
     FROM itsm_tickets`,
  );
  return {
    ...stats,
    byState: Object.fromEntries(byState.map((r) => [r.state, r.count])),
    openByPriority: Object.fromEntries(byPriority.map((r) => [r.priority, r.count])),
    openByType: Object.fromEntries(byType.map((r) => [r.type, r.count])),
  };
}
