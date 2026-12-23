import { query, one } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

export const STAGES = [
  'Prospecting', 'Qualification', 'Needs Analysis', 'Value Proposition', 'Id. Decision Makers',
  'Perception Analysis', 'Proposal/Price Quote', 'Negotiation/Review', 'Closed Won', 'Closed Lost',
] as const;
const STAGE_PROBABILITY: Record<string, number> = {
  'Prospecting': 10, 'Qualification': 20, 'Needs Analysis': 30, 'Value Proposition': 40, 'Id. Decision Makers': 50,
  'Perception Analysis': 60, 'Proposal/Price Quote': 70, 'Negotiation/Review': 80, 'Closed Won': 100, 'Closed Lost': 0,
};
const OPEN_STAGES = STAGES.filter((s) => s !== 'Closed Won' && s !== 'Closed Lost');
export const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'] as const;
const ACTIVITY_TYPES = ['Task', 'Call', 'Meeting', 'Email'];

function checkStage(v: string): string {
  const m = STAGES.find((s) => s.toLowerCase() === String(v).toLowerCase());
  if (!m) badRequest(`Invalid stage "${v}". Valid stages: ${STAGES.join(', ')}`);
  return m;
}
function checkLeadStatus(v: string): string {
  const m = LEAD_STATUSES.find((s) => s.toLowerCase() === String(v).toLowerCase());
  if (!m) badRequest(`Invalid lead status "${v}". Valid: ${LEAD_STATUSES.join(', ')}`);
  return m;
}
function checkDate(v: string | null | undefined, label: string): string | null {
  if (v == null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) badRequest(`${label} must be YYYY-MM-DD`);
  return v;
}
function checkAmount(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) badRequest('amount must be a non-negative number');
  return n;
}

const OPP_COLS = `o.id, o.name, o.account_id AS "accountId", a.name AS "accountName", o.stage, o.amount, o.close_date AS "closeDate",
  o.probability, o.owner_email AS "ownerEmail", o.lead_source AS "leadSource", o.next_step AS "nextStep",
  o.created_at AS "createdAt", o.updated_at AS "updatedAt"`;

async function shapeOpps(rows: any[]) {
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    weightedAmount: Math.round(Number(r.amount) * Number(r.probability)) / 100,
    ownerName: r.ownerEmail ? people[r.ownerEmail]?.name || r.ownerEmail : null,
  }));
}

export async function pipelineSummary() {
  const opps = await query<any>(`SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id`);
  const byStage = STAGES.map((stage) => {
    const list = opps.filter((o) => o.stage === stage);
    return {
      stage,
      count: list.length,
      totalAmount: list.reduce((s, o) => s + Number(o.amount), 0),
      weightedAmount: Math.round(list.reduce((s, o) => s + Number(o.amount) * Number(o.probability) / 100, 0)),
    };
  });
  const open = opps.filter((o) => OPEN_STAGES.includes(o.stage));
  const qStart = new Date();
  qStart.setMonth(Math.floor(qStart.getMonth() / 3) * 3, 1);
  qStart.setHours(0, 0, 0, 0);
  const won = opps.filter((o) => o.stage === 'Closed Won');
  const wonThisQuarter = won.filter((o) => new Date(o.updatedAt) >= qStart);
  const leadsByStatus = await query<{ status: string; count: number }>(`SELECT status, count(*)::int AS count FROM crm_leads GROUP BY status`);
  const openActivities = await one<{ count: number }>(`SELECT count(*)::int AS count FROM crm_activities WHERE status = 'Open'`);
  const shapedOpen = await shapeOpps(open.slice().sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 5));
  return {
    openPipeline: { count: open.length, totalAmount: open.reduce((s, o) => s + Number(o.amount), 0), weightedAmount: Math.round(open.reduce((s, o) => s + Number(o.amount) * Number(o.probability) / 100, 0)) },
    closedWon: { count: won.length, totalAmount: won.reduce((s, o) => s + Number(o.amount), 0), thisQuarterCount: wonThisQuarter.length, thisQuarterAmount: wonThisQuarter.reduce((s, o) => s + Number(o.amount), 0) },
    closedLost: { count: opps.filter((o) => o.stage === 'Closed Lost').length },
    byStage,
    leadsByStatus: Object.fromEntries(leadsByStatus.map((r) => [r.status, r.count])),
    openActivities: openActivities?.count ?? 0,
    topOpenOpportunities: shapedOpen,
  };
}

export async function listAccounts(opts: { q?: string; industry?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(a.name ILIKE $${params.length} OR a.industry ILIKE $${params.length})`);
  }
  if (opts.industry) {
    params.push(opts.industry);
    where.push(`lower(a.industry) = lower($${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(
    `SELECT a.id, a.name, a.industry, a.website, a.employees, a.annual_revenue AS "annualRevenue", a.owner_email AS "ownerEmail",
       a.type, a.billing_country AS "billingCountry", a.phone, a.created_at AS "createdAt",
       (SELECT count(*)::int FROM crm_contacts c WHERE c.account_id = a.id) AS "contactCount",
       (SELECT count(*)::int FROM crm_opportunities o WHERE o.account_id = a.id) AS "opportunityCount",
       (SELECT coalesce(sum(o.amount),0)::float8 FROM crm_opportunities o WHERE o.account_id = a.id AND o.stage NOT IN ('Closed Lost')) AS "openPipeline"
     FROM crm_accounts a ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.name LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, ownerName: r.ownerEmail ? people[r.ownerEmail]?.name || r.ownerEmail : null }));
}

export async function getAccount(id: number) {
  const [account] = (await listAccounts({ limit: 200 })).filter((a) => a.id === id);
  if (!account) notFound(`Account ${id}`);
  const contacts = await query<any>(`SELECT id, account_id AS "accountId", name, title, email, phone, owner_email AS "ownerEmail", created_at AS "createdAt" FROM crm_contacts WHERE account_id = $1 ORDER BY name`, [id]);
  const opps = await shapeOpps(await query<any>(`SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id WHERE o.account_id = $1 ORDER BY o.amount DESC`, [id]));
  return { ...account, contacts, opportunities: opps };
}

export async function createAccount(input: { name: string; industry?: string; website?: string; employees?: number; annualRevenue?: number; ownerEmail?: string; type?: string; billingCountry?: string; phone?: string; actor?: string }) {
  if (!input.name || !input.name.trim()) badRequest('name is required');
  const owner = await requireUser(input.ownerEmail || input.actor);
  const row = await one<any>(
    `INSERT INTO crm_accounts (name, industry, website, employees, annual_revenue, owner_email, type, billing_country, phone)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, name, industry, website, employees, annual_revenue AS "annualRevenue", owner_email AS "ownerEmail", type, billing_country AS "billingCountry", phone, created_at AS "createdAt"`,
    [input.name.trim(), input.industry || null, input.website || null, input.employees ?? null, input.annualRevenue ?? null, owner.email, input.type || 'Customer', input.billingCountry || null, input.phone || null],
  );
  return row!;
}

export async function listContacts(opts: { accountId?: number; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.accountId != null) {
    params.push(opts.accountId);
    where.push(`c.account_id = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.email ILIKE $${params.length} OR c.title ILIKE $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(
    `SELECT c.id, c.account_id AS "accountId", a.name AS "accountName", c.name, c.title, c.email, c.phone, c.owner_email AS "ownerEmail", c.created_at AS "createdAt"
     FROM crm_contacts c LEFT JOIN crm_accounts a ON a.id = c.account_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.name LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, ownerName: r.ownerEmail ? people[r.ownerEmail]?.name || r.ownerEmail : null }));
}

export async function createContact(input: { accountId?: number; name: string; title?: string; email?: string; phone?: string; ownerEmail?: string; actor?: string }) {
  if (!input.name || !input.name.trim()) badRequest('name is required');
  if (input.accountId != null) {
    const acc = await one(`SELECT 1 FROM crm_accounts WHERE id = $1`, [input.accountId]);
    if (!acc) notFound(`Account ${input.accountId}`);
  }
  const owner = await requireUser(input.ownerEmail || input.actor);
  const row = await one<any>(
    `INSERT INTO crm_contacts (account_id, name, title, email, phone, owner_email) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, account_id AS "accountId", name, title, email, phone, owner_email AS "ownerEmail", created_at AS "createdAt"`,
    [input.accountId ?? null, input.name.trim(), input.title || null, input.email || null, input.phone || null, owner.email],
  );
  return row!;
}

const LEAD_COLS = `l.id, l.name, l.company, l.title, l.email, l.phone, l.source, l.status, l.rating, l.owner_email AS "ownerEmail", l.notes, l.created_at AS "createdAt", l.updated_at AS "updatedAt"`;

async function shapeLeads(rows: any[]) {
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, ownerName: r.ownerEmail ? people[r.ownerEmail]?.name || r.ownerEmail : null }));
}

export async function listLeads(opts: { status?: string; q?: string; owner?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    params.push(checkLeadStatus(opts.status));
    where.push(`l.status = $${params.length}`);
  }
  if (opts.owner) {
    params.push(opts.owner);
    where.push(`lower(l.owner_email) = lower($${params.length})`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(l.name ILIKE $${params.length} OR l.company ILIKE $${params.length} OR l.email ILIKE $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(`SELECT ${LEAD_COLS} FROM crm_leads l ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.updated_at DESC LIMIT $${params.length}`, params);
  return shapeLeads(rows);
}

export async function createLead(input: { name: string; company?: string; title?: string; email?: string; phone?: string; source?: string; status?: string; rating?: string; ownerEmail?: string; notes?: string; actor?: string }) {
  if (!input.name || !input.name.trim()) badRequest('name is required');
  const status = input.status ? checkLeadStatus(input.status) : 'New';
  const owner = await requireUser(input.ownerEmail || input.actor);
  const row = await one<any>(
    `INSERT INTO crm_leads (name, company, title, email, phone, source, status, rating, owner_email, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${LEAD_COLS.replace(/l\./g, '')}`,
    [input.name.trim(), input.company || null, input.title || null, input.email || null, input.phone || null, input.source || null, status, input.rating || null, owner.email, input.notes || ''],
  );
  return (await shapeLeads([row]))[0];
}

export async function updateLead(id: number, patch: { name?: string; company?: string; title?: string; email?: string; phone?: string; source?: string; status?: string; rating?: string; ownerEmail?: string; notes?: string }) {
  const existing = await one<any>(`SELECT ${LEAD_COLS} FROM crm_leads l WHERE l.id = $1`, [id]);
  if (!existing) notFound(`Lead ${id}`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.name !== undefined) set('name', patch.name);
  if (patch.company !== undefined) set('company', patch.company);
  if (patch.title !== undefined) set('title', patch.title);
  if (patch.email !== undefined) set('email', patch.email);
  if (patch.phone !== undefined) set('phone', patch.phone);
  if (patch.source !== undefined) set('source', patch.source);
  if (patch.status !== undefined) set('status', checkLeadStatus(patch.status));
  if (patch.rating !== undefined) set('rating', patch.rating);
  if (patch.notes !== undefined) set('notes', patch.notes);
  if (patch.ownerEmail !== undefined) set('owner_email', (await requireUser(patch.ownerEmail)).email);
  if (!sets.length) return (await shapeLeads([existing]))[0];
  sets.push('updated_at = now()');
  params.push(id);
  const row = await one<any>(`UPDATE crm_leads l SET ${sets.join(', ')} WHERE l.id = $${params.length} RETURNING ${LEAD_COLS.replace(/l\./g, '')}`, params);
  return (await shapeLeads([row]))[0];
}

export async function listOpportunities(opts: { stage?: string; accountId?: number; owner?: string; q?: string; openOnly?: boolean; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.stage) {
    params.push(checkStage(opts.stage));
    where.push(`o.stage = $${params.length}`);
  }
  if (opts.openOnly) where.push(`o.stage NOT IN ('Closed Won','Closed Lost')`);
  if (opts.accountId != null) {
    params.push(opts.accountId);
    where.push(`o.account_id = $${params.length}`);
  }
  if (opts.owner) {
    params.push(opts.owner);
    where.push(`lower(o.owner_email) = lower($${params.length})`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(o.name ILIKE $${params.length} OR a.name ILIKE $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(
    `SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.close_date NULLS LAST, o.amount DESC LIMIT $${params.length}`,
    params,
  );
  return shapeOpps(rows);
}

export async function createOpportunity(input: { name: string; accountId?: number; stage?: string; amount?: number; closeDate?: string; probability?: number; ownerEmail?: string; leadSource?: string; nextStep?: string; actor?: string }) {
  if (!input.name || !input.name.trim()) badRequest('name is required');
  const stage = input.stage ? checkStage(input.stage) : 'Prospecting';
  const amount = input.amount !== undefined ? checkAmount(input.amount) : 0;
  const probability = input.probability !== undefined ? Number(input.probability) : STAGE_PROBABILITY[stage];
  if (!(probability >= 0 && probability <= 100)) badRequest('probability must be between 0 and 100');
  if (input.accountId != null) {
    const acc = await one(`SELECT 1 FROM crm_accounts WHERE id = $1`, [input.accountId]);
    if (!acc) notFound(`Account ${input.accountId}`);
  }
  const owner = await requireUser(input.ownerEmail || input.actor);
  const row = await one<any>(
    `INSERT INTO crm_opportunities (name, account_id, stage, amount, close_date, probability, owner_email, lead_source, next_step)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [input.name.trim(), input.accountId ?? null, stage, amount, checkDate(input.closeDate, 'closeDate'), probability, owner.email, input.leadSource || null, input.nextStep || null],
  );
  const [opp] = await shapeOpps(await query<any>(`SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id WHERE o.id = $1`, [row.id]));
  return opp;
}

export async function updateOpportunity(id: number, patch: { name?: string; accountId?: number | null; stage?: string; amount?: number; closeDate?: string | null; probability?: number; ownerEmail?: string; leadSource?: string; nextStep?: string }) {
  const existing = await one<any>(`SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id WHERE o.id = $1`, [id]);
  if (!existing) notFound(`Opportunity ${id}`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.name !== undefined) set('name', patch.name);
  if (patch.accountId !== undefined) {
    if (patch.accountId != null) {
      const acc = await one(`SELECT 1 FROM crm_accounts WHERE id = $1`, [patch.accountId]);
      if (!acc) notFound(`Account ${patch.accountId}`);
    }
    set('account_id', patch.accountId);
  }
  if (patch.amount !== undefined) set('amount', checkAmount(patch.amount));
  if (patch.closeDate !== undefined) set('close_date', checkDate(patch.closeDate, 'closeDate'));
  if (patch.leadSource !== undefined) set('lead_source', patch.leadSource);
  if (patch.nextStep !== undefined) set('next_step', patch.nextStep);
  if (patch.ownerEmail !== undefined) set('owner_email', (await requireUser(patch.ownerEmail)).email);
  if (patch.stage !== undefined) {
    const stage = checkStage(patch.stage);
    set('stage', stage);
    if (patch.probability === undefined) set('probability', STAGE_PROBABILITY[stage]);
  }
  if (patch.probability !== undefined) {
    const p = Number(patch.probability);
    if (!(p >= 0 && p <= 100)) badRequest('probability must be between 0 and 100');
    set('probability', p);
  }
  if (!sets.length) {
    const [opp] = await shapeOpps([existing]);
    return opp;
  }
  sets.push('updated_at = now()');
  params.push(id);
  await query(`UPDATE crm_opportunities SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  const [opp] = await shapeOpps(await query<any>(`SELECT ${OPP_COLS} FROM crm_opportunities o LEFT JOIN crm_accounts a ON a.id = o.account_id WHERE o.id = $1`, [id]));
  return opp;
}

export async function listActivities(opts: { status?: string; owner?: string; relatedToType?: string; relatedToId?: number; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    params.push(opts.status);
    where.push(`a.status = $${params.length}`);
  }
  if (opts.owner) {
    params.push(opts.owner);
    where.push(`lower(a.owner_email) = lower($${params.length})`);
  }
  if (opts.relatedToType) {
    params.push(opts.relatedToType);
    where.push(`a.related_to_type = $${params.length}`);
  }
  if (opts.relatedToId != null) {
    params.push(opts.relatedToId);
    where.push(`a.related_to_id = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(
    `SELECT a.id, a.subject, a.type, a.due_date AS "dueDate", a.status, a.related_to_type AS "relatedToType", a.related_to_id AS "relatedToId",
       a.owner_email AS "ownerEmail", a.notes, a.created_at AS "createdAt"
     FROM crm_activities a ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY (a.status = 'Open') DESC, a.due_date NULLS LAST LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, ownerName: r.ownerEmail ? people[r.ownerEmail]?.name || r.ownerEmail : null }));
}

export async function createActivity(input: { subject: string; type?: string; dueDate?: string; relatedToType?: string; relatedToId?: number; ownerEmail?: string; notes?: string; actor?: string }) {
  if (!input.subject || !input.subject.trim()) badRequest('subject is required');
  const type = input.type || 'Task';
  if (!ACTIVITY_TYPES.includes(type)) badRequest(`type must be one of: ${ACTIVITY_TYPES.join(', ')}`);
  if (input.relatedToType && !['Account', 'Opportunity', 'Lead'].includes(input.relatedToType)) badRequest('relatedToType must be Account, Opportunity or Lead');
  const owner = await requireUser(input.ownerEmail || input.actor);
  const row = await one<any>(
    `INSERT INTO crm_activities (subject, type, due_date, related_to_type, related_to_id, owner_email, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id, subject, type, due_date AS "dueDate", status, related_to_type AS "relatedToType", related_to_id AS "relatedToId", owner_email AS "ownerEmail", notes, created_at AS "createdAt"`,
    [input.subject.trim(), type, checkDate(input.dueDate, 'dueDate'), input.relatedToType || null, input.relatedToId ?? null, owner.email, input.notes || ''],
  );
  return { ...row, ownerName: owner.name };
}

export async function updateActivity(id: number, patch: { status?: string; dueDate?: string | null; notes?: string; ownerEmail?: string }) {
  const existing = await one<any>(`SELECT id FROM crm_activities WHERE id = $1`, [id]);
  if (!existing) notFound(`Activity ${id}`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.status !== undefined) {
    if (!['Open', 'Completed'].includes(patch.status)) badRequest('status must be Open or Completed');
    set('status', patch.status);
  }
  if (patch.dueDate !== undefined) set('due_date', checkDate(patch.dueDate, 'dueDate'));
  if (patch.notes !== undefined) set('notes', patch.notes);
  if (patch.ownerEmail !== undefined) set('owner_email', (await requireUser(patch.ownerEmail)).email);
  if (!sets.length) badRequest('Nothing to update');
  params.push(id);
  const row = await one<any>(
    `UPDATE crm_activities SET ${sets.join(', ')} WHERE id = $${params.length}
     RETURNING id, subject, type, due_date AS "dueDate", status, related_to_type AS "relatedToType", related_to_id AS "relatedToId", owner_email AS "ownerEmail", notes, created_at AS "createdAt"`,
    params,
  );
  return row!;
}

export { AppError };
