import 'dotenv/config';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { resolveDbConfig, query, exec, closeDb, type ResolvedDb } from '../src/lib/db';

pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1700, (v: string) => parseFloat(v));

const now = new Date();
const ago = (o: { d?: number; h?: number; m?: number }) => new Date(now.getTime() - ((o.d ?? 0) * 86400 + (o.h ?? 0) * 3600 + (o.m ?? 0) * 60) * 1000);
const ahead = (o: { d?: number; h?: number; m?: number }) => new Date(now.getTime() + ((o.d ?? 0) * 86400 + (o.h ?? 0) * 3600 + (o.m ?? 0) * 60) * 1000);
const ymd = (d: Date) => {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const daysFromToday = (n: number) => { const d = new Date(now); d.setDate(d.getDate() + n); return ymd(d); };
/** Local wall-clock time on the day that is `offset` days from today. */
const dayAt = (offset: number, hour: number, minute = 0) => {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d;
};

type Q = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** Quote a PostgreSQL identifier (database name) safely. */
function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

/** PostgreSQL only: create the target database if it does not exist yet (SQLSTATE 3D000). */
async function ensurePostgresDatabase(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    await client.end();
    return;
  } catch (err: any) {
    if (err?.code !== '3D000') throw err;
  }
  let dbName = '';
  let adminUrl = '';
  try {
    const u = new URL(url);
    dbName = decodeURIComponent(u.pathname.replace(/^\//, ''));
    u.pathname = '/postgres';
    adminUrl = u.toString();
  } catch {
    throw new Error('The database in DATABASE_URL does not exist and the URL could not be parsed to create it');
  }
  if (!dbName) throw new Error('DATABASE_URL does not contain a database name');
  console.log(`→ Database "${dbName}" does not exist — creating it…`);
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
  } catch (createErr: any) {
    // 42P04 = duplicate_database (race with another process) — safe to ignore
    if (createErr?.code !== '42P04') throw createErr;
  } finally {
    await admin.end();
  }
}

const READY_TABLES = ['users', 'api_keys', 'emails', 'jira_issues'];

/** --check: exit 0 when the schema is ready, exit 2 when the database/tables are missing, exit 1 on connection errors. */
async function checkSchema(cfg: ResolvedDb): Promise<number> {
  if (cfg.dialect === 'sqlite') {
    const file = cfg.sqlitePath!;
    if (file !== ':memory:' && !fs.existsSync(file)) {
      console.log('empty');
      return 2;
    }
    try {
      const rows = await query<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'api_keys', 'emails', 'jira_issues')`);
      if (rows.length < READY_TABLES.length) {
        console.log('empty');
        return 2;
      }
      // Older SQLite files from before a schema change may lack newer columns — make sure api_keys is usable.
      try {
        await query(`SELECT scopes FROM api_keys LIMIT 1`);
      } catch {
        console.log('empty');
        return 2;
      }
      console.log('ready');
      return 0;
    } catch (err: any) {
      console.error(`Cannot open SQLite database at ${file}: ${err?.message || err}`);
      return 1;
    }
  }
  const client = new pg.Client({ connectionString: cfg.postgresUrl, connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
  } catch (err: any) {
    if (err?.code === '3D000') {
      console.log('database-missing');
      return 2;
    }
    console.error(`Cannot connect to PostgreSQL: ${err?.message || err}`);
    return 1;
  }
  try {
    const res = await client.query(
      `SELECT to_regclass('public.users') IS NOT NULL AS users, to_regclass('public.api_keys') IS NOT NULL AS api_keys,
              to_regclass('public.emails') IS NOT NULL AS emails, to_regclass('public.jira_issues') IS NOT NULL AS jira_issues`,
    );
    const row = res.rows[0];
    const ready = Boolean(row.users && row.api_keys && row.emails && row.jira_issues);
    console.log(ready ? 'ready' : 'empty');
    return ready ? 0 : 2;
  } finally {
    await client.end();
  }
}

/** Locate the schema file for the active dialect (env MOCK_SCHEMA_PATH points at the PostgreSQL schema). */
function resolveSchemaPath(dialect: ResolvedDb['dialect']): string {
  const envPath = process.env.MOCK_SCHEMA_PATH;
  if (dialect === 'postgres') return envPath || path.join(process.cwd(), 'src/lib/schema.sql');
  if (envPath) {
    const sibling = path.join(path.dirname(envPath), 'schema.sqlite.sql');
    return fs.existsSync(sibling) ? sibling : envPath;
  }
  return path.join(process.cwd(), 'src/lib/schema.sqlite.sql');
}

async function main() {
  const cfg = resolveDbConfig();
  const checkOnly = process.argv.includes('--check');
  if (checkOnly) {
    let code = 1;
    try {
      code = await checkSchema(cfg);
    } catch (err: any) {
      console.error(err?.message || err);
      code = 1;
    }
    await closeDb();
    process.exit(code);
  }

  if (cfg.dialect === 'postgres') {
    await ensurePostgresDatabase(cfg.postgresUrl!);
  } else if (cfg.sqlitePath !== ':memory:') {
    fs.mkdirSync(path.dirname(cfg.sqlitePath!), { recursive: true });
  }

  const schemaPath = resolveSchemaPath(cfg.dialect);
  const schema = fs.readFileSync(schemaPath, 'utf8');
  console.log(`→ Applying schema (${cfg.dialect})…`);
  await exec(schema);
  const db: Q = { query: async (text, params) => ({ rows: await query(text, params) }) };

  // ───────────────────────────── Users ─────────────────────────────
  console.log('→ Seeding directory…');
  const users = [
    ['meera.nair@acme.com', 'Meera Nair', 'Chief Executive Officer', 'Executive', 'New York', null, 'ACME-0001', '+1-212-555-0101', '2018-03-12', '#8e1537'],
    ['alex.chen@acme.com', 'Alex Chen', 'Chief Technology Officer', 'Technology', 'Singapore', 'meera.nair@acme.com', 'ACME-0002', '+65-6555-0102', '2019-01-07', '#0972d3'],
    ['robert.liu@acme.com', 'Robert Liu', 'Chief Financial Officer', 'Finance', 'Hong Kong', 'meera.nair@acme.com', 'ACME-0003', '+852-2555-0103', '2019-06-03', '#3f8624'],
    ['priya.sharma@acme.com', 'Priya Sharma', 'VP of Engineering', 'Engineering', 'Singapore', 'alex.chen@acme.com', 'ACME-0004', '+65-6555-0104', '2020-02-17', '#7d3c98'],
    ['marcus.johnson@acme.com', 'Marcus Johnson', 'Engineering Manager, Platform', 'Engineering', 'Austin', 'priya.sharma@acme.com', 'ACME-0005', '+1-512-555-0105', '2021-04-05', '#c0392b'],
    ['sarah.kim@acme.com', 'Sarah Kim', 'Product Manager', 'Product', 'San Francisco', 'alex.chen@acme.com', 'ACME-0006', '+1-415-555-0106', '2021-09-13', '#d35400'],
    ['david.okafor@acme.com', 'David Okafor', 'IT Support Manager', 'IT', 'London', 'alex.chen@acme.com', 'ACME-0007', '+44-20-5550-0107', '2020-11-02', '#16a085'],
    ['lena.petrov@acme.com', 'Lena Petrov', 'Security Engineer', 'Security', 'Berlin', 'alex.chen@acme.com', 'ACME-0008', '+49-30-5550-0108', '2022-01-10', '#2c3e50'],
    ['james.wilson@acme.com', 'James Wilson', 'Director of Sales', 'Sales', 'New York', 'meera.nair@acme.com', 'ACME-0009', '+1-212-555-0109', '2020-08-24', '#b7950b'],
    ['sofia.rossi@acme.com', 'Sofia Rossi', 'Account Executive', 'Sales', 'Milan', 'james.wilson@acme.com', 'ACME-0010', '+39-02-5550-0110', '2022-05-16', '#af7ac5'],
    ['nina.patel@acme.com', 'Nina Patel', 'Customer Success Manager', 'Customer Success', 'Toronto', 'james.wilson@acme.com', 'ACME-0011', '+1-416-555-0111', '2022-09-01', '#1f618d'],
    ['hannah.lee@acme.com', 'Hannah Lee', 'HR Business Partner', 'People', 'Seoul', 'meera.nair@acme.com', 'ACME-0012', '+82-2-555-0112', '2021-02-22', '#cb4335'],
    ['tom.becker@acme.com', 'Tom Becker', 'Finance Analyst', 'Finance', 'Frankfurt', 'robert.liu@acme.com', 'ACME-0013', '+49-69-5550-0113', '2022-03-14', '#229954'],
    ['emily.zhang@acme.com', 'Emily Zhang', 'Senior Backend Engineer', 'Engineering', 'Singapore', 'marcus.johnson@acme.com', 'ACME-0014', '+65-6555-0114', '2023-01-09', '#5dade2'],
    ['diego.morales@acme.com', 'Diego Morales', 'Site Reliability Engineer', 'Engineering', 'Mexico City', 'marcus.johnson@acme.com', 'ACME-0015', '+52-55-5550-0115', '2023-06-19', '#e67e22'],
    ['lucas.meyer@acme.com', 'Lucas Meyer', 'Fresher Software Engineer', 'Engineering', 'Berlin', 'marcus.johnson@acme.com', 'ACME-0016', '+49-30-5550-0116', '2026-11-02', '#2980b9'],
    ['aisha.khan@acme.com', 'Aisha Khan', 'Fresher Data Analyst', 'Data & Analytics', 'London', 'priya.sharma@acme.com', 'ACME-0017', '+44-20-5550-0117', '2026-11-02', '#8e44ad'],
    ['minh.tran@acme.com', 'Minh Tran', 'Fresher QA Engineer', 'Engineering', 'Singapore', 'marcus.johnson@acme.com', 'ACME-0018', '+65-6555-0118', '2026-11-02', '#16a085'],
    ['olivia.brown@acme.com', 'Olivia Brown', 'Fresher Business Analyst', 'Product', 'Toronto', 'sarah.kim@acme.com', 'ACME-0019', '+1-416-555-0119', '2026-12-01', '#d35400'],
    ['ethan.wright@acme.com', 'Ethan Wright', 'Fresher Software Engineer', 'Engineering', 'Austin', 'marcus.johnson@acme.com', 'ACME-0020', '+1-512-555-0120', '2027-01-04', '#c0392b'],
    ['noah.williams@acme.com', 'Noah Williams', 'OJT Trainee — Platform Operations', 'Engineering', 'Austin', 'marcus.johnson@acme.com', 'ACME-0021', '+1-512-555-0121', '2026-11-16', '#7f8c8d'],
    ['yuki.tanaka@acme.com', 'Yuki Tanaka', 'OJT Trainee — Sales Operations', 'Sales', 'Tokyo', 'james.wilson@acme.com', 'ACME-0022', '+81-3-5550-0122', '2026-12-01', '#af7ac5'],
    ['grace.liu@acme.com', 'Grace Liu', 'OJT Trainee — IT Support', 'IT', 'Singapore', 'david.okafor@acme.com', 'ACME-0023', '+65-6555-0123', '2026-12-14', '#1abc9c'],
  ] as const;
  for (const u of users) {
    await db.query(
      `INSERT INTO users (email, name, job_title, department, location, manager_email, employee_id, phone, hire_date, avatar_color, timezone)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...u, u[4] === 'New York' || u[4] === 'Toronto' ? 'America/New_York' : u[4] === 'San Francisco' ? 'America/Los_Angeles' : u[4] === 'Austin' ? 'America/Chicago' : u[4] === 'London' || u[4] === 'Berlin' || u[4] === 'Milan' || u[4] === 'Frankfurt' ? 'Europe/Berlin' : u[4] === 'Tokyo' ? 'Asia/Tokyo' : 'Asia/Singapore'],
    );
  }
  // ───────────────────────────── API keys (bearer auth) ─────────────────────────────
  console.log('→ Seeding API keys…');
  const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
  const readScopes = ['workspace', 'directory', 'mail', 'jira', 'sharepoint', 'calendar', 'teams', 'chat', 'docs', 'itsm', 'people', 'crm', 'identity', 'training', 'rooms', 'competency', 'devices', 'telegram'].map((s) => `${s}:read`);
  const apiKeyDefs: [string, string, string, string, string[], string, number, Date, Date, Date | null, Date | null][] = [
    ['Full access — demo (Alex Chen)', 'Seed key with full access to every system and API-key management.', 'acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy', 'alex.chen@acme.com', ['*'], 'active', 42, ago({ d: 30 }), ago({ h: 1 }), null, null],
    ['Read-only analyst — demo (Priya Sharma)', 'Can read every system but cannot mutate anything.', 'acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu', 'priya.sharma@acme.com', readScopes, 'active', 17, ago({ d: 21 }), ago({ h: 3 }), null, null],
    ['Sales assistant — demo (James Wilson)', 'Workspace, directory, mail, calendar, teams, chat and CRM full access; SharePoint and Confluence read-only.', 'acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs', 'james.wilson@acme.com', ['workspace:*', 'directory:*', 'mail:*', 'calendar:*', 'teams:*', 'chat:*', 'crm:*', 'sharepoint:read', 'docs:read'], 'active', 8, ago({ d: 12 }), ago({ d: 1 }), null, null],
    ['Legacy reporting bot (revoked)', 'Decommissioned integration — kept for audit purposes.', 'acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy', 'david.okafor@acme.com', ['workspace:read', 'directory:read', 'itsm:read', 'crm:read'], 'revoked', 231, ago({ d: 90 }), ago({ d: 12 }), null, ago({ d: 10 })],
    ['CI pipeline (expired)', 'Automation key that expired and must be rotated.', 'acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy', 'david.okafor@acme.com', ['workspace:read', 'directory:read', 'jira:read', 'itsm:read', 'itsm:write'], 'active', 64, ago({ d: 60 }), ago({ d: 2 }), ago({ d: 2 }), null],
  ];
  for (const k of apiKeyDefs) {
    await db.query(
      `INSERT INTO api_keys (name, description, prefix, key_hash, owner_email, scopes, status, request_count, created_at, last_used_at, expires_at, revoked_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12)`,
      [k[0], k[1], k[2].slice(0, 16), sha256(k[2]), k[3], JSON.stringify(k[4]), k[5], k[6], k[7], k[8], k[9], k[10]],
    );
  }

  const allEmails = users.map((u) => u[0]);
  const nameOf: Record<string, string> = Object.fromEntries(users.map((u) => [u[0], u[1]]));

  // ───────────────────────────── SharePoint ─────────────────────────────
  console.log('→ Seeding SharePoint…');
  const sites: Record<string, { id: number }> = {};
  const siteDefs = [
    ['Engineering Hub', 'engineering', 'Runbooks, architecture docs and engineering meeting notes.', 'priya.sharma@acme.com', '#03787c'],
    ['Company Policies', 'policies', 'HR, security and compliance policies for all Acme employees.', 'hannah.lee@acme.com', '#8e1537'],
    ['Sales Enablement', 'sales', 'Pricing, proposals and competitive collateral for the sales team.', 'james.wilson@acme.com', '#b7950b'],
    ['Finance Shared', 'finance', 'Budgets, forecasts and monthly financial reports.', 'robert.liu@acme.com', '#3f8624'],
  ];
  for (const s of siteDefs) {
    const r = await db.query(`INSERT INTO sp_sites (name, slug, description, owner_email, color) VALUES ($1,$2,$3,$4,$5) RETURNING id`, s);
    sites[s[1]] = { id: r.rows[0].id };
  }

  async function folder(site: string, parentId: number | null, name: string, by: string, description = '') {
    const r = await db.query(
      `INSERT INTO sp_items (site_id, parent_id, name, kind, created_by, modified_by, description, created_at, updated_at) VALUES ($1,$2,$3,'folder',$4,$4,$5,$6,$6) RETURNING id`,
      [sites[site].id, parentId, name, by, description, ago({ d: 40 })],
    );
    return r.rows[0].id as number;
  }
  async function file(site: string, parentId: number | null, name: string, mime: string, content: string, by: string, at: Date, opts: { description?: string; tags?: string[]; versions?: { content: string; by: string; comment: string; at: Date }[] } = {}) {
    const size = Buffer.byteLength(content, 'utf8');
    const version = 1 + (opts.versions?.length ?? 0);
    const r = await db.query(
      `INSERT INTO sp_items (site_id, parent_id, name, kind, mime_type, encoding, size, content, version, created_by, modified_by, description, tags, created_at, updated_at)
       VALUES ($1,$2,$3,'file',$4,'utf8',$5,$6,$7,$8,$8,$9,$10::jsonb,$11,$12) RETURNING id`,
      [sites[site].id, parentId, name, mime, size, content, version, by, opts.description || '', JSON.stringify(opts.tags || []), at, at],
    );
    const id = r.rows[0].id as number;
    let cur = content;
    let v = 1;
    await db.query(`INSERT INTO sp_versions (item_id, version, encoding, size, content, modified_by, comment, created_at) VALUES ($1,1,'utf8',$2,$3,$4,'Initial version',$5)`, [id, Buffer.byteLength(cur, 'utf8'), cur, by, at]);
    for (const ver of opts.versions || []) {
      v++;
      cur = ver.content;
      await db.query(`INSERT INTO sp_versions (item_id, version, encoding, size, content, modified_by, comment, created_at) VALUES ($1,$2,'utf8',$3,$4,$5,$6,$7)`, [id, v, Buffer.byteLength(cur, 'utf8'), cur, ver.by, ver.comment, ver.at]);
    }
    return id;
  }

  const engRoot = null;
  const engRunbooks = await folder('engineering', engRoot, 'Runbooks', 'priya.sharma@acme.com', 'Operational runbooks');
  const engArch = await folder('engineering', engRoot, 'Architecture', 'priya.sharma@acme.com', 'Architecture reviews and decision records');
  const engNotes = await folder('engineering', engRoot, 'Meeting Notes', 'priya.sharma@acme.com', 'Weekly sync and planning notes');
  const runbookV1 = '# Cutover Runbook — Acme Cloud\n\n1. Freeze deployments (T-24h)\n2. Snapshot primary DB\n3. Enable dual-write\n4. Shift 10% traffic\n5. Validate error budget\n';
  const runbookV2 = '# Cutover Runbook — Acme Cloud\n\n## Pre-flight (T-24h)\n- Freeze deployments in Jira (label: `cutover-freeze`)\n- Snapshot primary database and verify restore in staging\n- Confirm DNS TTL lowered to 60s\n\n## Cutover window\n1. Enable dual-write via feature flag `migration.dual_write`\n2. Shift 10% traffic → 50% → 100% in 30-minute steps\n3. Watch p99 latency (< 350ms) and error rate (< 0.5%)\n\n## Rollback\n- Disable `migration.dual_write`, point DNS back to legacy cluster\n- Page the on-call SRE (PagerDuty: platform-primary)\n';
  const cutoverId = await file('engineering', engRunbooks, 'cutover-runbook.md', 'text/markdown', runbookV2, 'diego.morales@acme.com', ago({ d: 1, h: 3 }), {
    description: 'Step-by-step runbook for the Q4 cloud migration cutover.', tags: ['migration', 'runbook', 'oncall'],
    versions: [{ content: runbookV1, by: 'diego.morales@acme.com', comment: 'First draft', at: ago({ d: 8 }) }],
  });
  const oncallId = await file('engineering', engRunbooks, 'oncall-handbook.md', 'text/markdown',
    '# On-call Handbook\n\n## Rotation\n- Primary: 1 week, Monday 09:00 → Monday 09:00\n- Secondary: escalation after 10 minutes without acknowledgement\n\n## Severity levels\n- **SEV1** – customer-facing outage: page immediately, open a Jira Incident, start a Teams bridge\n- **SEV2** – degraded service: respond within 30 minutes\n- **SEV3** – internal impact only: handle during business hours\n\n## Handover checklist\n- Open incidents and their current status\n- Recent deploys and feature flag changes\n- Known noisy alerts\n', 'marcus.johnson@acme.com', ago({ d: 12 }), { description: 'On-call expectations, escalation paths and handover checklist.', tags: ['oncall', 'process'] });
  const archId = await file('engineering', engArch, 'architecture-review.md', 'text/markdown',
    '# Architecture Review — Multi-region Active/Active\n\n**Status:** Accepted (2026-11-18)\n\n## Context\nAcme Cloud currently runs active/passive between `us-east-1` and `eu-west-1`. The RTO of 45 minutes no longer meets customer commitments.\n\n## Decision\nMove the API tier and Postgres read replicas to active/active with global DNS failover. Writes stay in the primary region with synchronous replication to the secondary.\n\n## Consequences\n- RTO reduced to < 5 minutes\n- ~18% higher database cost\n- Requires idempotent write paths across all services\n', 'priya.sharma@acme.com', ago({ d: 5 }), { description: 'ADR for multi-region active/active API tier.', tags: ['architecture', 'adr'] });
  const engPlanId = await file('engineering', engNotes, 'q4-planning-notes.md', 'text/markdown',
    '# Q4 Engineering Planning — Notes\n\n**Attendees:** Alex Chen, Priya Sharma, Marcus Johnson, Sarah Kim, Diego Morales\n\n## Priorities\n1. Complete cloud migration cutover before Dec 15\n2. SOC 2 Type II evidence collection (owner: Lena Petrov)\n3. Reduce p99 checkout latency from 480ms to < 300ms\n4. Close out 12 outstanding security findings\n\n## Risks\n- Migration window overlaps with Black Friday freeze\n- Two backend reqs still open (see Jira ENG project)\n', 'priya.sharma@acme.com', ago({ d: 3 }), { description: 'Notes from Q4 planning session.', tags: ['planning', 'q4'] });

  const polHR = await folder('policies', null, 'HR', 'hannah.lee@acme.com', 'People policies');
  const polSec = await folder('policies', null, 'Security', 'lena.petrov@acme.com', 'Security policies and plans');
  await file('policies', polHR, 'employee-handbook.md', 'text/markdown',
    '# Acme Employee Handbook\n\n## Working at Acme\nWe are a remote-first company with hubs in Singapore, New York, London and Berlin.\n\n## Time off\n- 25 days of paid time off per year, plus public holidays\n- Submit requests in Workday at least 5 business days in advance\n- Sick leave does not require advance notice\n\n## Equipment\n- New hires receive a laptop and a $500 home-office stipend\n- Requests go through the IT Service Desk (ServiceNow)\n', 'hannah.lee@acme.com', ago({ d: 60 }), { description: 'Master employee handbook (v2026).', tags: ['handbook', 'hr'] });
  await file('policies', polHR, 'remote-work-policy.md', 'text/markdown',
    '# Remote Work Policy\n\n- Employees may work remotely up to 100% of the time\n- Core collaboration hours: 10:00–15:00 local time\n- International travel: max 30 consecutive days without manager approval\n', 'hannah.lee@acme.com', ago({ d: 45 }), { description: 'Remote work eligibility and expectations.', tags: ['hr', 'remote'] });
  const accessV1 = '# Access Control Policy\n\nAll access requires manager approval. Passwords must be 12+ characters.\n';
  const accessV2 = '# Access Control Policy\n\nAll access requires manager approval. Passwords must be 12+ characters and MFA is required for all SaaS applications.\n';
  const accessV3 = '# Access Control Policy (v3.0)\n\n## Principles\n- Least privilege and quarterly access reviews (owner: Security)\n- MFA is mandatory for all SaaS applications via Okta\n- Production access requires just-in-time approval with a 4-hour expiry\n- Privileged accounts are reviewed monthly\n\n## Access reviews\nManagers must certify direct reports\' access within 5 business days of the quarterly review request.\n';
  const accessId = await file('policies', polSec, 'access-control-policy.md', 'text/markdown', accessV3, 'lena.petrov@acme.com', ago({ d: 2, h: 4 }), {
    description: 'Access control policy — v3 adds just-in-time production access.', tags: ['security', 'policy', 'soc2'],
    versions: [
      { content: accessV2, by: 'lena.petrov@acme.com', comment: 'Require MFA for all SaaS apps', at: ago({ d: 30 }) },
      { content: accessV1, by: 'lena.petrov@acme.com', comment: 'Initial policy', at: ago({ d: 90 }) },
    ],
  });
  await file('policies', polSec, 'incident-response-plan.md', 'text/markdown',
    '# Incident Response Plan\n\n## Roles\n- **Incident Commander:** on-call Engineering Manager\n- **Comms Lead:** Product Manager\n- **Scribe:** on-call SRE\n\n## Phases\n1. Detect — alerting or customer report (ServiceNow incident)\n2. Triage — assign severity P1–P4 within 15 minutes\n3. Contain — mitigate customer impact first\n4. Eradicate & Recover\n5. Post-incident review within 5 business days\n', 'lena.petrov@acme.com', ago({ d: 20 }), { description: 'How Acme detects, triages and reviews security and reliability incidents.', tags: ['security', 'incident'] });

  await file('sales', null, 'pricing-sheet-q4.csv', 'text/csv', 'tier,seats,annual_price_usd,discount\nStarter,1-50,12000,0\nGrowth,51-250,48000,0.10\nEnterprise,251+,120000,0.15\n', 'james.wilson@acme.com', ago({ d: 9 }), { description: 'Q4 2026 price book (internal).', tags: ['pricing', 'q4'] });
  await file('sales', null, 'globex-proposal.md', 'text/markdown',
    '# Proposal — Globex Corporation\n\n**Prepared for:** Globex Procurement\n**Owner:** Sofia Rossi (AE), Nina Patel (CSM)\n\n## Scope\n- 400 Enterprise seats\n- Multi-region active/active deployment\n- Premium support (15-minute P1 response)\n\n## Commercials\n- Year 1: $142,000 (15% enterprise discount)\n- Year 2+: $148,000\n\n## Timeline\n- Signature target: end of this month\n- Onboarding: 4 weeks\n', 'sofia.rossi@acme.com', ago({ d: 4 }), { description: 'Active proposal for the Globex Enterprise renewal + expansion.', tags: ['proposal', 'globex'] });
  await file('sales', null, 'security-questionnaire-responses.md', 'text/markdown',
    '# Security Questionnaire — Standard Responses\n\n**Q: Do you have SOC 2 Type II?**\nA: Yes — report available under NDA. Annual audit window ends in February.\n\n**Q: Where is customer data stored?**\nA: Primary in `us-east-1`, EU customers pinned to `eu-west-1`. Encryption at rest (AES-256) and in transit (TLS 1.3).\n\n**Q: Is MFA enforced for employees?**\nA: Yes, via Okta for all SaaS and production access.\n', 'lena.petrov@acme.com', ago({ d: 15 }), { description: 'Reusable answers for customer security reviews.', tags: ['security', 'sales'] });

  await file('finance', null, 'fy27-budget-draft.csv', 'text/csv', 'department,fy26_actual,fy27_budget,change_pct\nEngineering,8420000,9100000,0.081\nSales,5100000,5600000,0.098\nPeople,1200000,1350000,0.125\nSecurity,1900000,2250000,0.184\n', 'tom.becker@acme.com', ago({ d: 6 }), { description: 'Draft FY27 budget by department (not yet approved).', tags: ['budget', 'fy27'] });
  await file('finance', null, 'monthly-cloud-cost-report.md', 'text/markdown',
    '# Monthly Cloud Cost Report\n\n| Service | Last month | This month | Δ |\n|---|---|---|---|\n| Compute (EKS) | $182,400 | $176,900 | -3.0% |\n| Database (RDS) | $96,200 | $101,750 | +5.8% |\n| Storage & CDN | $38,900 | $37,200 | -4.4% |\n| **Total** | **$317,500** | **$315,850** | **-0.5%** |\n\n**Note:** Database increase is driven by the migration dual-write phase; expected to normalize after cutover.\n', 'tom.becker@acme.com', ago({ d: 2 }), { description: 'Cloud spend summary for finance review.', tags: ['finops', 'report'] });

  // shares
  await db.query(`INSERT INTO sp_shares (item_id, email, role, created_by) VALUES ($1,'alex.chen@acme.com','owner','priya.sharma@acme.com'), ($2,'priya.sharma@acme.com','read','diego.morales@acme.com'), ($3,'alex.chen@acme.com','edit','lena.petrov@acme.com'), ($4,'alex.chen@acme.com','read','james.wilson@acme.com')`, [engRunbooks, cutoverId, accessId, await (async () => (await db.query(`SELECT id FROM sp_items WHERE name = 'globex-proposal.md'`)).rows[0].id)()]);

  // ───────────────────────────── Mail ─────────────────────────────
  console.log('→ Seeding mail…');
  let threadSeq = 0;
  async function seedThread(subject: string, messages: { from: string; to: string[]; cc?: string[]; body: string; at: Date; readBy?: string[]; importance?: string; attachments?: any[] }[]) {
    const threadId = `seed-thread-${++threadSeq}@mail.acme.com`;
    let prevId: number | null = null;
    for (const m of messages) {
      const readBy = new Set((m.readBy || []).map((e) => e.toLowerCase()));
      const attachments = JSON.stringify(m.attachments || []);
      const sent = await db.query(
        `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, in_reply_to, attachments, received_at, sent_at)
         VALUES ($1,'sent',$1,$2,$3::jsonb,$4::jsonb,'[]'::jsonb,$5,$6,$7,true,$8,$9,$10::jsonb,$11,$11) RETURNING id`,
        [m.from, nameOf[m.from], JSON.stringify(m.to), JSON.stringify(m.cc || []), subject, m.body, m.importance || 'normal', threadId, prevId, attachments, m.at],
      );
      const sentId = sent.rows[0].id as number;
      for (const rcpt of [...new Set([...m.to, ...(m.cc || [])])].filter((r) => r !== m.from)) {
        await db.query(
          `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, in_reply_to, attachments, received_at)
           VALUES ($1,'inbox',$2,$3,$4::jsonb,$5::jsonb,'[]'::jsonb,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,
          [rcpt, m.from, nameOf[m.from], JSON.stringify(m.to), JSON.stringify(m.cc || []), subject, m.body, m.importance || 'normal', readBy.has(rcpt.toLowerCase()), threadId, prevId, attachments, m.at],
        );
      }
      prevId = sentId;
    }
  }

  await seedThread('Q4 Cloud Migration — cutover plan', [
    { from: 'priya.sharma@acme.com', to: ['alex.chen@acme.com', 'marcus.johnson@acme.com', 'diego.morales@acme.com'], cc: ['sarah.kim@acme.com'], at: ago({ d: 2, h: 4 }), readBy: ['alex.chen@acme.com', 'marcus.johnson@acme.com', 'sarah.kim@acme.com'], importance: 'high', attachments: [{ name: 'cutover-runbook.md', size: 860, contentType: 'text/markdown', fileId: cutoverId }], body: `Hi team,\n\nI've attached the updated cutover runbook for the Q4 cloud migration. A few open items before we can lock the Go/No-Go:\n\n1. Diego — confirm the rollback DNS step is rehearsed in staging.\n2. Marcus — are we fully staffed for the overnight window?\n3. Alex — do you want to keep the Black Friday deploy freeze in place?\n\nProposed cutover window: Thursday 22:00–02:00 SGT.\n\nThanks,\nPriya` },
    { from: 'diego.morales@acme.com', to: ['priya.sharma@acme.com', 'alex.chen@acme.com', 'marcus.johnson@acme.com'], cc: ['sarah.kim@acme.com'], at: ago({ d: 2, h: 1 }), readBy: ['priya.sharma@acme.com', 'marcus.johnson@acme.com'], body: `Rollback rehearsal completed in staging this morning — DNS failback took 3m12s and the dual-write toggle behaved as expected.\n\nOne caveat: the snapshot restore step needs an extra 15 minutes because the staging volume is smaller than prod. I've updated section 2 of the runbook (v2) to reflect the timing.\n\n— Diego` },
    { from: 'marcus.johnson@acme.com', to: ['priya.sharma@acme.com', 'alex.chen@acme.com', 'diego.morales@acme.com'], cc: ['sarah.kim@acme.com'], at: ago({ h: 5 }), readBy: ['priya.sharma@acme.com'], importance: 'high', body: `Staffing is confirmed: Diego primary, Emily secondary, and I'll be on the bridge as incident commander.\n\n@Alex — we still need your call on the deploy freeze before I can mark OPS-142 ready for the Go/No-Go meeting. Could you respond today?\n\nMarcus` },
  ]);

  await seedThread('SOC 2 evidence request — access reviews', [
    { from: 'lena.petrov@acme.com', to: ['alex.chen@acme.com', 'david.okafor@acme.com'], cc: ['hannah.lee@acme.com'], at: ago({ h: 9 }), importance: 'high', attachments: [{ name: 'access-control-policy.md', size: 1200, contentType: 'text/markdown', fileId: accessId }], body: `Hi Alex and David,\n\nOur SOC 2 Type II audit window starts in three weeks. I need the following evidence for the access control control (CC6.1):\n\n- Q4 user access review sign-offs from all managers\n- List of privileged accounts in AWS and Okta\n- Evidence that MFA is enforced for all SaaS applications\n\nThe updated Access Control Policy (v3) is attached for reference.\n\nDeadline for evidence: end of next week.\n\nBest,\nLena` },
    { from: 'david.okafor@acme.com', to: ['lena.petrov@acme.com'], cc: ['alex.chen@acme.com', 'hannah.lee@acme.com'], at: ago({ h: 6 }), readBy: ['alex.chen@acme.com'], body: `Lena,\n\nI can pull the privileged account list from Okta and AWS IAM by Wednesday. MFA enforcement evidence is straightforward — every app in Okta is set to require MFA.\n\nThe manager sign-offs are the long pole. Alex, can you nudge the engineering managers to complete theirs?\n\nDavid` },
  ]);

  await seedThread('Customer escalation — Globex rollout blocked', [
    { from: 'james.wilson@acme.com', to: ['alex.chen@acme.com', 'sarah.kim@acme.com', 'nina.patel@acme.com'], cc: ['priya.sharma@acme.com'], at: ago({ h: 3 }), importance: 'high', attachments: [{ name: 'globex-proposal.md', size: 640, contentType: 'text/markdown' }], body: `Team,\n\nGlobex's VP of Procurement just called. Their security review flagged two blockers before they will sign the renewal:\n\n1. They need written confirmation of our multi-region failover RTO (< 5 minutes).\n2. They want SSO (SAML) enabled for their tenant before the pilot starts.\n\nRenewal value is $142K ARR and their signature target is end of month. Nina and I are on a call with them tomorrow morning — can someone from Engineering join?\n\nJames` },
    { from: 'sarah.kim@acme.com', to: ['james.wilson@acme.com', 'alex.chen@acme.com', 'nina.patel@acme.com'], cc: ['priya.sharma@acme.com'], at: ago({ h: 2, m: 10 }), readBy: ['james.wilson@acme.com'], body: `I can join the call tomorrow. The architecture review for active/active was accepted last week, so we can share the RTO target confidently — but note the API tier cutover hasn't happened yet.\n\nAlex, can you confirm what we're comfortable committing to in writing?\n\nSarah` },
  ]);

  await seedThread('Weekly Engineering Sync', [
    { from: 'priya.sharma@acme.com', to: ['alex.chen@acme.com', 'marcus.johnson@acme.com', 'sarah.kim@acme.com', 'diego.morales@acme.com', 'emily.zhang@acme.com'], at: ago({ d: 1, h: 2 }), readBy: ['marcus.johnson@acme.com', 'sarah.kim@acme.com', 'diego.morales@acme.com', 'emily.zhang@acme.com'], attachments: [{ name: 'q4-planning-notes.md', size: 900, contentType: 'text/markdown', fileId: engPlanId }], body: `Hi all,\n\nAgenda for this week's sync (tomorrow 10:00, Teams):\n\n- Migration cutover readiness (Diego)\n- Checkout latency work — status of ENG-118 (Emily)\n- SOC 2 evidence timeline (Lena will join for 10 min)\n- Hiring: two open backend roles\n\nNotes from planning are attached.\n\nPriya` },
    { from: 'emily.zhang@acme.com', to: ['priya.sharma@acme.com'], cc: ['alex.chen@acme.com', 'marcus.johnson@acme.com', 'sarah.kim@acme.com', 'diego.morales@acme.com'], at: ago({ d: 1 }), readBy: ['priya.sharma@acme.com', 'marcus.johnson@acme.com'], body: `Quick update before the sync: the checkout latency fix is in code review. p99 in staging dropped from 470ms to 285ms after adding the composite index and caching the pricing lookup.\n\nI'd like to ship it behind a feature flag on Thursday.\n\nEmily` },
  ]);

  await seedThread('Invoice INV-20491 overdue — action needed', [
    { from: 'tom.becker@acme.com', to: ['alex.chen@acme.com'], cc: ['priya.sharma@acme.com', 'robert.liu@acme.com'], at: ago({ d: 3, h: 6 }), readBy: ['alex.chen@acme.com', 'priya.sharma@acme.com', 'robert.liu@acme.com'], body: `Hi Alex,\n\nVendor invoice INV-20491 from CloudScale Inc. ($18,400) is 14 days overdue and has been escalated to Finance. It looks like the purchase order was never approved in the system.\n\nCould you confirm the work was delivered and approve the PO so we can process payment?\n\nThanks,\nTom` },
  ]);

  await seedThread('Interview feedback — Staff Engineer candidate', [
    { from: 'hannah.lee@acme.com', to: ['alex.chen@acme.com', 'priya.sharma@acme.com'], at: ago({ d: 1, h: 8 }), body: `Hi Alex and Priya,\n\nThank you for interviewing the Staff Engineer candidate yesterday. Please submit your scorecards in the hiring tool by Thursday EOD so the committee can meet on Friday.\n\nAs a reminder, the debrief is scheduled for Friday 15:00.\n\nBest,\nHannah` },
  ]);

  await seedThread('Reminder: Benefits enrollment closes Friday', [
    { from: 'hannah.lee@acme.com', to: allEmails.filter((e) => e !== 'hannah.lee@acme.com'), at: ago({ d: 2, h: 2 }), readBy: ['priya.sharma@acme.com', 'marcus.johnson@acme.com', 'james.wilson@acme.com', 'david.okafor@acme.com', 'tom.becker@acme.com', 'sofia.rossi@acme.com', 'nina.patel@acme.com', 'lena.petrov@acme.com'], body: `Hello everyone,\n\nThis is a reminder that the annual benefits enrollment window closes this Friday at 18:00 local time. If you have not reviewed your selections (health, dental, retirement contributions), please do so in the Workday portal.\n\nQuestions? Reply to this email or book time with me.\n\nHannah\nPeople Team` },
  ]);

  await seedThread('IT maintenance window — Sunday 02:00–05:00 UTC', [
    { from: 'david.okafor@acme.com', to: allEmails.filter((e) => e !== 'david.okafor@acme.com'), at: ago({ d: 4, h: 1 }), readBy: ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com', 'james.wilson@acme.com', 'hannah.lee@acme.com', 'lena.petrov@acme.com', 'sarah.kim@acme.com'], body: `Hi all,\n\nIT will perform scheduled maintenance on the identity provider (Okta) and VPN gateway this Sunday between 02:00 and 05:00 UTC. Expect brief interruptions when signing in to SaaS applications.\n\nNo action is required. A status update will be posted in #it-help when the work is complete.\n\nDavid Okafor\nIT Support Manager` },
  ]);

  await seedThread('Re: Contract renewal — Initech', [
    { from: 'james.wilson@acme.com', to: ['alex.chen@acme.com'], at: ago({ d: 6 }), readBy: ['alex.chen@acme.com'], body: `Alex,\n\nGood news — Initech's CFO verbally agreed to renew for another 2 years at 250 seats. They asked for a short technical letter confirming our uptime SLA (99.95%) and disaster recovery posture.\n\nCan you review the draft letter in SharePoint (Sales Enablement) and add your signature?\n\nThanks,\nJames` },
  ]);

  await seedThread('Monthly cloud cost report — database spend up 5.8%', [
    { from: 'tom.becker@acme.com', to: ['alex.chen@acme.com', 'priya.sharma@acme.com'], cc: ['robert.liu@acme.com'], at: ago({ d: 2, h: 7 }), readBy: ['alex.chen@acme.com', 'priya.sharma@acme.com'], attachments: [{ name: 'monthly-cloud-cost-report.md', size: 1100, contentType: 'text/markdown' }], body: `Hi,\n\nAttached is this month's cloud cost report. Overall spend is flat (-0.5%), but database costs are up 5.8% month-over-month. I assume this is the migration dual-write work?\n\nCould you confirm the expected duration so we can update the forecast?\n\nThanks,\nTom` },
    { from: 'priya.sharma@acme.com', to: ['tom.becker@acme.com'], cc: ['alex.chen@acme.com', 'robert.liu@acme.com'], at: ago({ d: 2, h: 3 }), readBy: ['alex.chen@acme.com', 'tom.becker@acme.com'], body: `Tom — correct, the increase is the dual-write phase for the cloud migration. We expect it to normalize roughly two weeks after cutover. I'll ask Diego to add a line to the report.\n\nPriya` },
  ]);

  await seedThread('Draft: Board update — platform reliability', [
    { from: 'alex.chen@acme.com', to: ['meera.nair@acme.com', 'tom.becker@acme.com'], at: ago({ h: 1 }), body: `Meera, Tom,\n\nAhead of the board meeting next week, here is the draft reliability section:\n\n- Uptime YTD: 99.97% (target 99.95%)\n- p99 API latency improved 14% after the caching rollout\n- One SEV1 incident in Q4 (brief checkout outage, root cause: connection pool exhaustion)\n- Cloud migration on track for cutover before Dec 15\n\nHappy to adjust the framing.\n\nAlex` },
  ]);

  // drafts in Alex's Drafts folder
  await db.query(
    `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, subject, body, importance, is_read, thread_id, attachments, received_at)
     VALUES ('alex.chen@acme.com','drafts','alex.chen@acme.com','Alex Chen','["meera.nair@acme.com","tom.becker@acme.com"]'::jsonb,'[]'::jsonb,$1,$2,'normal',true,'seed-draft-1@mail.acme.com','[]'::jsonb,$3)`,
    ['Draft: Board update — platform reliability', `Meera, Tom,\n\nAhead of the board meeting next week, here is the draft reliability section:\n\n- Uptime YTD: 99.97% (target 99.95%)\n- p99 API latency improved 14% after the caching rollout\n- One SEV1 incident in Q4 (brief checkout outage, root cause: connection pool exhaustion)\n- Cloud migration on track for cutover before Dec 15\n\nHappy to adjust the framing.\n\nAlex`, ago({ h: 1 })],
  );
  await db.query(
    `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, subject, body, importance, is_read, thread_id, attachments, received_at)
     VALUES ('alex.chen@acme.com','drafts','alex.chen@acme.com','Alex Chen','["david.okafor@acme.com"]'::jsonb,'[]'::jsonb,$1,$2,'normal',true,'seed-draft-2@mail.acme.com','[]'::jsonb,$3)`,
    ['Re: SOC 2 evidence request — access reviews', `David,\n\nI'll ping the engineering managers today and ask them to complete their access review sign-offs by Tuesday. Let's track it in the SEC project.\n\nAlex`, ago({ d: 1, h: 2 })],
  );

  // extra direct mailbox copies: spam, archive, trash for Alex; a couple for Priya
  const extra = [
    ['alex.chen@acme.com', 'spam', 'promo@clouddeals.example', 'Cloud Deals', '["alex.chen@acme.com"]', 'Last chance: 70% off annual cloud credits!', 'Limited-time offer for Acme Corp. Claim your credits today by clicking the link below.', false, false, ago({ d: 1, h: 4 })],
    ['alex.chen@acme.com', 'spam', 'noreply@phish-test.example', 'Account Security', '["alex.chen@acme.com"]', 'Your mailbox will be deactivated', 'Please confirm your password within 24 hours to avoid deactivation.', false, false, ago({ d: 2, h: 9 })],
    ['alex.chen@acme.com', 'archive', 'david.okafor@acme.com', 'David Okafor', '["alex.chen@acme.com"]', 'Office move — floor plan update', 'Hi Alex, the Singapore office expansion is complete. Your team is now on level 12. Facilities will move your belongings on Friday.', true, true, ago({ d: 21 })],
    ['alex.chen@acme.com', 'archive', 'priya.sharma@acme.com', 'Priya Sharma', '["alex.chen@acme.com"]', 'Engineering offsite — summary', 'Thanks for joining the offsite. Key decisions: (1) focus Q4 on migration, (2) freeze non-critical projects, (3) hire two backend engineers.', true, true, ago({ d: 34 })],
    ['alex.chen@acme.com', 'trash', 'events@techconf.example', 'TechConf 2027', '["alex.chen@acme.com"]', 'Early-bird speaker invitation', 'We would love to have you speak at TechConf 2027. Let us know if you are interested!', true, false, ago({ d: 5 })],
    ['priya.sharma@acme.com', 'inbox', 'david.okafor@acme.com', 'David Okafor', '["priya.sharma@acme.com"]', 'New laptop allocation — Engineering', 'Hi Priya, the three new MacBook Pros for your incoming hires have arrived. Please ask the new starters to raise a ServiceNow request on day one.', false, false, ago({ h: 8 })],
  ] as const;
  for (const e of extra) {
    await db.query(
      `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, subject, body, is_read, is_starred, thread_id, received_at, sent_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$11)`,
      [e[0], e[1], e[2], e[3], JSON.stringify(e[4]), e[5], e[6], e[7], e[8], `seed-extra-${Math.random().toString(36).slice(2)}@mail.acme.com`, e[9]],
    );
  }
  // star a couple of emails
  await db.query(`UPDATE emails SET is_starred = true WHERE mailbox='alex.chen@acme.com' AND subject IN ('SOC 2 evidence request — access reviews','Q4 Cloud Migration — cutover plan')`);

  // ───────────────────────────── Jira ─────────────────────────────
  console.log('→ Seeding Jira…');
  const projects: Record<string, { id: number; seq: number }> = {};
  for (const p of [
    ['OPS', 'Platform Operations', 'Reliability, infrastructure and cloud migration work.', 'marcus.johnson@acme.com', '#0052cc', 140],
    ['ENG', 'Core Engineering', 'Product backend and frontend engineering.', 'priya.sharma@acme.com', '#6554c0', 120],
    ['SEC', 'Security & Compliance', 'SOC 2, access management and security remediation.', 'lena.petrov@acme.com', '#de350b', 110],
    ['IT', 'Internal IT', 'Internal tooling, endpoints and employee IT requests.', 'david.okafor@acme.com', '#00875a', 100],
  ] as const) {
    const r = await db.query(`INSERT INTO jira_projects (key, name, description, lead_email, color, issue_seq, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [...p, ago({ d: 180 })]);
    projects[p[0]] = { id: r.rows[0].id, seq: p[5] };
  }
  const sprints: Record<string, number> = {};
  const sprintDefs = [
    ['OPS', 'OPS Sprint 24 — Migration Cutover', 'Complete cutover readiness and execute the migration.', 'active', daysFromToday(-5), daysFromToday(9)],
    ['OPS', 'OPS Sprint 25 — Post-cutover Stabilization', 'Stabilize after cutover and decommission legacy cluster.', 'future', daysFromToday(10), daysFromToday(24)],
    ['ENG', 'ENG Sprint 12', 'Checkout latency and API hardening.', 'active', daysFromToday(-4), daysFromToday(10)],
    ['SEC', 'SEC Q4 Hardening', 'Close audit findings before the SOC 2 window.', 'active', daysFromToday(-7), daysFromToday(7)],
    ['IT', 'IT Sprint 8', 'Endpoint refresh and SaaS cleanup.', 'active', daysFromToday(-3), daysFromToday(11)],
  ] as const;
  for (const s of sprintDefs) {
    const r = await db.query(`INSERT INTO jira_sprints (project_id, name, goal, state, start_date, end_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [projects[s[0]].id, s[1], s[2], s[3], s[4], s[5]]);
    sprints[s[1]] = r.rows[0].id;
  }
  const issueIds: Record<string, number> = {};
  async function issue(o: {
    key: string; project: string; summary: string; description: string; type: string; status: string; priority: string; assignee?: string; reporter: string;
    labels?: string[]; sprint?: string; points?: number; due?: string; resolution?: string; parent?: string; created: Date; updated: Date;
    comments?: { by: string; body: string; at: Date }[]; history?: { by: string; field: string; from?: string; to: string; at: Date }[];
  }) {
    const seq = Number(o.key.split('-')[1]);
    projects[o.project].seq = Math.max(projects[o.project].seq, seq);
    const r = await db.query(
      `INSERT INTO jira_issues (key, project_id, summary, description, issue_type, status, priority, assignee_email, reporter_email, labels, sprint_id, story_points, due_date, resolution, parent_key, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [o.key, projects[o.project].id, o.summary, o.description, o.type, o.status, o.priority, o.assignee ?? null, o.reporter, JSON.stringify(o.labels || []), o.sprint ? sprints[o.sprint] : null, o.points ?? null, o.due ?? null, o.resolution ?? (o.status === 'Done' ? 'Done' : null), o.parent ?? null, o.created, o.updated],
    );
    issueIds[o.key] = r.rows[0].id;
    await db.query(`INSERT INTO jira_history (issue_key, actor_email, field, from_value, to_value, created_at) VALUES ($1,$2,'created',NULL,$3,$4)`, [o.key, o.reporter, `${o.type} in ${o.project}`, o.created]);
    for (const h of o.history || []) {
      await db.query(`INSERT INTO jira_history (issue_key, actor_email, field, from_value, to_value, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [o.key, h.by, h.field, h.from ?? null, h.to, h.at]);
    }
    for (const c of o.comments || []) {
      await db.query(`INSERT INTO jira_comments (issue_key, author_email, body, created_at) VALUES ($1,$2,$3,$4)`, [o.key, c.by, c.body, c.at]);
    }
  }

  await issue({ key: 'OPS-142', project: 'OPS', summary: 'Execute Q4 cloud migration cutover', description: 'Track the cutover of production traffic from the legacy cluster to the new multi-region platform.\n\nAcceptance criteria:\n- [ ] Go/No-Go meeting completed\n- [ ] Deploy freeze confirmed\n- [ ] Dual-write enabled and verified\n- [ ] 100% traffic on new platform for 48h with no SEV1/SEV2\n\nRunbook: Engineering Hub / Runbooks / cutover-runbook.md', type: 'Epic', status: 'In Progress', priority: 'Highest', assignee: 'marcus.johnson@acme.com', reporter: 'priya.sharma@acme.com', labels: ['migration', 'q4'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 13, due: daysFromToday(3), created: ago({ d: 21 }), updated: ago({ h: 5 }), comments: [{ by: 'marcus.johnson@acme.com', body: 'Blocked on Alex\'s decision about the Black Friday deploy freeze. Everything else is green.', at: ago({ h: 5 }) }, { by: 'priya.sharma@acme.com', body: 'Go/No-Go is scheduled for Thursday 14:00 SGT with a Teams bridge.', at: ago({ h: 4 }) }], history: [{ by: 'marcus.johnson@acme.com', field: 'status', from: 'To Do', to: 'In Progress', at: ago({ d: 10 }) }] });
  await issue({ key: 'OPS-143', project: 'OPS', summary: 'Rehearse DNS rollback in staging', description: 'Verify the rollback path documented in the cutover runbook, including DNS TTL and dual-write toggle.', type: 'Task', status: 'Done', priority: 'High', assignee: 'diego.morales@acme.com', reporter: 'marcus.johnson@acme.com', labels: ['migration', 'runbook'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 3, created: ago({ d: 9 }), updated: ago({ d: 2, h: 2 }), comments: [{ by: 'diego.morales@acme.com', body: 'Rehearsal complete. Failback took 3m12s; updated the runbook to v2.', at: ago({ d: 2, h: 2 }) }], history: [{ by: 'diego.morales@acme.com', field: 'status', from: 'In Progress', to: 'Done', at: ago({ d: 2, h: 2 }) }] });
  await issue({ key: 'OPS-144', project: 'OPS', summary: 'Provision read replicas in eu-west-1', description: 'Create two Postgres read replicas in eu-west-1 for the active/active API tier. Include connection pooling and monitoring.', type: 'Task', status: 'In Progress', priority: 'High', assignee: 'emily.zhang@acme.com', reporter: 'marcus.johnson@acme.com', labels: ['migration', 'database'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 5, due: daysFromToday(1), created: ago({ d: 8 }), updated: ago({ d: 1, h: 6 }), comments: [{ by: 'emily.zhang@acme.com', body: 'Replicas are up in staging. Waiting on the security group change from IT before promoting to production.', at: ago({ d: 1, h: 6 }) }] });
  await issue({ key: 'OPS-145', project: 'OPS', summary: 'Reduce p99 latency on /v2/checkout to under 300ms', description: 'Checkout p99 is 480ms at peak. Suspected causes: missing composite index on orders and uncached pricing lookups.', type: 'Story', status: 'In Review', priority: 'High', assignee: 'emily.zhang@acme.com', reporter: 'sarah.kim@acme.com', labels: ['performance', 'checkout'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 8, due: daysFromToday(2), created: ago({ d: 12 }), updated: ago({ h: 20 }), comments: [{ by: 'emily.zhang@acme.com', body: 'PR #4821 is ready for review. Staging p99 is 285ms after the index and pricing cache changes.', at: ago({ d: 1 }) }, { by: 'marcus.johnson@acme.com', body: 'Nice improvement. Please add a load test result to the PR before we merge.', at: ago({ h: 20 }) }], history: [{ by: 'emily.zhang@acme.com', field: 'status', from: 'In Progress', to: 'In Review', at: ago({ d: 1 }) }] });
  await issue({ key: 'OPS-146', project: 'OPS', summary: 'Decommission legacy cluster after stabilization', description: 'After 7 days of stable traffic on the new platform, snapshot and terminate the legacy cluster. Update cost forecasts.', type: 'Task', status: 'To Do', priority: 'Medium', assignee: 'diego.morales@acme.com', reporter: 'priya.sharma@acme.com', labels: ['migration', 'finops'], sprint: 'OPS Sprint 25 — Post-cutover Stabilization', points: 5, due: daysFromToday(14), created: ago({ d: 6 }), updated: ago({ d: 6 }) });
  await issue({ key: 'OPS-147', project: 'OPS', summary: 'SEV2: Elevated 5xx errors on payments API', description: 'Between 09:12 and 09:41 UTC the payments API returned 5xx for ~2.3% of requests. Root cause: connection pool exhaustion after a traffic spike.', type: 'Incident', status: 'Done', priority: 'Highest', assignee: 'diego.morales@acme.com', reporter: 'diego.morales@acme.com', labels: ['incident', 'sev2', 'payments'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 3, resolution: 'Fixed', created: ago({ d: 4, h: 8 }), updated: ago({ d: 3 }), comments: [{ by: 'diego.morales@acme.com', body: 'Mitigated by raising the pool limit and rolling restart. Follow-up: add pool saturation alert (OPS-148).', at: ago({ d: 4, h: 7 }) }], history: [{ by: 'diego.morales@acme.com', field: 'status', from: 'In Progress', to: 'Done', at: ago({ d: 3 }) }] });
  await issue({ key: 'OPS-148', project: 'OPS', summary: 'Add alert for DB connection pool saturation', description: 'Page on-call when pool utilisation exceeds 85% for 5 minutes. Include runbook link in the alert.', type: 'Task', status: 'To Do', priority: 'Medium', assignee: 'diego.morales@acme.com', reporter: 'diego.morales@acme.com', labels: ['observability'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 2, created: ago({ d: 3 }), updated: ago({ d: 3 }) });
  await issue({ key: 'OPS-149', project: 'OPS', summary: 'Upgrade Kubernetes nodes to 1.32', description: 'Rolling upgrade of all EKS node groups to Kubernetes 1.32. Deprecated APIs must be removed first.', type: 'Task', status: 'Blocked', priority: 'Medium', assignee: 'diego.morales@acme.com', reporter: 'marcus.johnson@acme.com', labels: ['kubernetes', 'upgrade'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 5, due: daysFromToday(-1), created: ago({ d: 15 }), updated: ago({ d: 2 }), comments: [{ by: 'diego.morales@acme.com', body: 'Blocked until the migration cutover is done — the upgrade would disrupt the rollback plan.', at: ago({ d: 2 }) }], history: [{ by: 'diego.morales@acme.com', field: 'status', from: 'To Do', to: 'Blocked', at: ago({ d: 2 }) }] });
  await issue({ key: 'OPS-150', project: 'OPS', summary: 'Document post-cutover rollback communication plan', description: 'Draft the customer-facing status page templates and internal comms for the cutover window.', type: 'Task', status: 'In Progress', priority: 'Low', assignee: 'sarah.kim@acme.com', reporter: 'priya.sharma@acme.com', labels: ['migration', 'comms'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 2, created: ago({ d: 5 }), updated: ago({ d: 1, h: 1 }) });

  await issue({ key: 'OPS-151', project: 'OPS', summary: 'Decide Black Friday deploy freeze policy', description: 'OPS-142 is blocked on a decision from the CTO: do we keep the Black Friday deploy freeze for customer-facing services during the migration window, or allow low-risk changes?\n\nDecision needed before the Go/No-Go meeting.', type: 'Task', status: 'In Progress', priority: 'High', assignee: 'alex.chen@acme.com', reporter: 'marcus.johnson@acme.com', labels: ['migration', 'decision'], sprint: 'OPS Sprint 24 — Migration Cutover', points: 1, due: daysFromToday(1), created: ago({ d: 3 }), updated: ago({ h: 5 }), comments: [{ by: 'marcus.johnson@acme.com', body: 'Blocking OPS-142. My recommendation: freeze only customer-facing services, allow internal tooling changes with manager approval.', at: ago({ h: 5 }) }] });

  await issue({ key: 'ENG-118', project: 'ENG', summary: 'Add composite index on orders(tenant_id, created_at)', description: 'Slow checkout queries are doing sequential scans for large tenants. Add a composite index and verify with EXPLAIN ANALYZE.', type: 'Story', status: 'In Review', priority: 'High', assignee: 'emily.zhang@acme.com', reporter: 'sarah.kim@acme.com', labels: ['performance', 'database'], sprint: 'ENG Sprint 12', points: 5, due: daysFromToday(1), created: ago({ d: 10 }), updated: ago({ h: 22 }), comments: [{ by: 'emily.zhang@acme.com', body: 'Index created in staging; p95 query time dropped from 220ms to 18ms.', at: ago({ d: 1, h: 2 }) }] });
  await issue({ key: 'ENG-119', project: 'ENG', summary: 'Pricing lookup cache invalidation bug', description: 'When a price book is updated, cached entries for the tenant are not invalidated until TTL expiry (5 minutes). Invalidate on publish event.', type: 'Bug', status: 'In Progress', priority: 'High', assignee: 'emily.zhang@acme.com', reporter: 'sarah.kim@acme.com', labels: ['bug', 'pricing', 'checkout'], sprint: 'ENG Sprint 12', points: 3, due: daysFromToday(2), created: ago({ d: 7 }), updated: ago({ d: 1, h: 3 }) });
  await issue({ key: 'ENG-120', project: 'ENG', summary: 'Self-serve SAML SSO configuration for enterprise tenants', description: 'Globex requires SAML SSO before their pilot. Build a self-serve configuration screen (metadata URL, certificate upload, attribute mapping) and enforce SSO for tenant users.', type: 'Story', status: 'To Do', priority: 'Highest', assignee: 'emily.zhang@acme.com', reporter: 'james.wilson@acme.com', labels: ['enterprise', 'sso', 'globex'], sprint: 'ENG Sprint 12', points: 8, due: daysFromToday(10), created: ago({ d: 4 }), updated: ago({ h: 2 }), comments: [{ by: 'sarah.kim@acme.com', body: 'Globex is blocked on this. Scope for pilot: metadata URL + certificate upload only; attribute mapping can follow.', at: ago({ h: 2 }) }] });
  await issue({ key: 'ENG-121', project: 'ENG', summary: 'API rate limiting per tenant', description: 'Add token-bucket rate limiting per API key with configurable limits by plan tier. Return 429 with Retry-After.', type: 'Story', status: 'To Do', priority: 'Medium', assignee: 'marcus.johnson@acme.com', reporter: 'priya.sharma@acme.com', labels: ['api', 'reliability'], sprint: 'ENG Sprint 12', points: 5, due: daysFromToday(12), created: ago({ d: 6 }), updated: ago({ d: 6 }) });
  await issue({ key: 'ENG-122', project: 'ENG', summary: 'Fix webhook retries duplicating events after 5xx', description: 'Webhook deliveries that receive a 502 from the subscriber are retried twice within the same second, causing duplicate processing. Add exponential backoff and an idempotency key header.', type: 'Bug', status: 'In Progress', priority: 'Medium', assignee: 'emily.zhang@acme.com', reporter: 'nina.patel@acme.com', labels: ['bug', 'webhooks'], sprint: 'ENG Sprint 12', points: 3, due: daysFromToday(4), created: ago({ d: 5 }), updated: ago({ d: 2 }) });
  await issue({ key: 'ENG-123', project: 'ENG', summary: 'Improve onboarding checklist UI', description: 'New tenants drop off on step 3 of onboarding. Add progress indicators and a "skip for now" option.', type: 'Story', status: 'To Do', priority: 'Low', assignee: 'sarah.kim@acme.com', reporter: 'sarah.kim@acme.com', labels: ['ux', 'onboarding'], sprint: 'ENG Sprint 12', points: 3, created: ago({ d: 4 }), updated: ago({ d: 4 }) });
  await issue({ key: 'ENG-124', project: 'ENG', summary: 'Deprecate legacy v1 invoices endpoint', description: 'All active tenants have moved to /v2/invoices. Announce deprecation, add Sunset header, and remove the endpoint after 60 days.', type: 'Task', status: 'Done', priority: 'Low', assignee: 'marcus.johnson@acme.com', reporter: 'priya.sharma@acme.com', labels: ['api', 'deprecation'], sprint: 'ENG Sprint 12', points: 2, created: ago({ d: 14 }), updated: ago({ d: 5 }), resolution: 'Done', history: [{ by: 'marcus.johnson@acme.com', field: 'status', from: 'In Progress', to: 'Done', at: ago({ d: 5 }) }] });
  await issue({ key: 'ENG-125', project: 'ENG', summary: 'Hiring: Senior Backend Engineer (req #412)', description: 'Interview loop for the two open backend roles. Need interviewers from Platform and Payments teams.', type: 'Task', status: 'In Progress', priority: 'Medium', assignee: 'priya.sharma@acme.com', reporter: 'hannah.lee@acme.com', labels: ['hiring'], sprint: 'ENG Sprint 12', points: 2, created: ago({ d: 8 }), updated: ago({ d: 1, h: 8 }), comments: [{ by: 'hannah.lee@acme.com', body: 'Two candidates at onsite stage. Please submit scorecards by Thursday.', at: ago({ d: 1, h: 8 }) }] });

  await issue({ key: 'ENG-126', project: 'ENG', summary: 'Review multi-region cost impact for FY27 budget', description: 'Finance needs Engineering\'s sign-off on the incremental database and networking cost of the active/active architecture before the FY27 budget is finalized.', type: 'Task', status: 'To Do', priority: 'Medium', assignee: 'alex.chen@acme.com', reporter: 'tom.becker@acme.com', labels: ['finops', 'budget'], sprint: 'ENG Sprint 12', points: 2, due: daysFromToday(4), created: ago({ d: 4 }), updated: ago({ d: 1 }) });

  await issue({ key: 'SEC-101', project: 'SEC', summary: 'Complete Q4 user access review evidence', description: 'Collect manager sign-offs for all direct reports and store evidence in the audit folder. Required for SOC 2 CC6.1.', type: 'Task', status: 'In Progress', priority: 'Highest', assignee: 'lena.petrov@acme.com', reporter: 'lena.petrov@acme.com', labels: ['soc2', 'access-review'], sprint: 'SEC Q4 Hardening', points: 5, due: daysFromToday(5), created: ago({ d: 7 }), updated: ago({ h: 9 }), comments: [{ by: 'lena.petrov@acme.com', body: 'Emailed managers today. 4 of 9 sign-offs received so far.', at: ago({ h: 9 }) }] });
  await issue({ key: 'SEC-102', project: 'SEC', summary: 'Enforce MFA on all Okta applications', description: 'Verify every Okta app has an MFA policy attached; screenshot evidence for the auditor.', type: 'Task', status: 'In Review', priority: 'High', assignee: 'david.okafor@acme.com', reporter: 'lena.petrov@acme.com', labels: ['soc2', 'okta', 'mfa'], sprint: 'SEC Q4 Hardening', points: 3, due: daysFromToday(2), created: ago({ d: 9 }), updated: ago({ d: 1, h: 4 }) });
  await issue({ key: 'SEC-103', project: 'SEC', summary: 'Rotate exposed AWS access key', description: 'A developer access key was accidentally committed to a public gist. Key has been deactivated; rotate, audit CloudTrail, and add secret scanning.', type: 'Incident', status: 'Done', priority: 'Highest', assignee: 'lena.petrov@acme.com', reporter: 'lena.petrov@acme.com', labels: ['incident', 'aws', 'secrets'], sprint: 'SEC Q4 Hardening', points: 3, resolution: 'Fixed', created: ago({ d: 6 }), updated: ago({ d: 4, h: 5 }), comments: [{ by: 'lena.petrov@acme.com', body: 'Key rotated, CloudTrail shows no unauthorised usage. Secret scanning enabled for all repos.', at: ago({ d: 4, h: 5 }) }], history: [{ by: 'lena.petrov@acme.com', field: 'status', from: 'In Progress', to: 'Done', at: ago({ d: 4, h: 5 }) }] });
  await issue({ key: 'SEC-104', project: 'SEC', summary: 'Just-in-time production access with 4h expiry', description: 'Replace standing production access with JIT elevation approved by a manager. Target: zero standing admin roles.', type: 'Story', status: 'To Do', priority: 'High', assignee: 'david.okafor@acme.com', reporter: 'lena.petrov@acme.com', labels: ['soc2', 'access'], sprint: 'SEC Q4 Hardening', points: 8, due: daysFromToday(7), created: ago({ d: 12 }), updated: ago({ d: 2 }) });
  await issue({ key: 'SEC-105', project: 'SEC', summary: 'Review privileged accounts list for audit', description: 'Export AWS IAM and Okta admin roles; confirm each has a business owner.', type: 'Task', status: 'To Do', priority: 'Medium', assignee: 'david.okafor@acme.com', reporter: 'lena.petrov@acme.com', labels: ['soc2'], sprint: 'SEC Q4 Hardening', points: 2, due: daysFromToday(4), created: ago({ d: 5 }), updated: ago({ d: 5 }) });
  await issue({ key: 'SEC-106', project: 'SEC', summary: 'Phishing simulation results — Q4', description: 'Run the quarterly phishing simulation across all employees and report click rate to leadership.', type: 'Task', status: 'Blocked', priority: 'Low', assignee: 'lena.petrov@acme.com', reporter: 'alex.chen@acme.com', labels: ['awareness'], sprint: 'SEC Q4 Hardening', points: 2, created: ago({ d: 10 }), updated: ago({ d: 3 }), comments: [{ by: 'lena.petrov@acme.com', body: 'Waiting for the communications blackout to end after the migration cutover.', at: ago({ d: 3 }) }], history: [{ by: 'lena.petrov@acme.com', field: 'status', from: 'To Do', to: 'Blocked', at: ago({ d: 3 }) }] });

  await issue({ key: 'IT-88', project: 'IT', summary: 'New hire equipment: 3 laptops for Engineering', description: 'Order and image 3 MacBook Pros for Engineering new hires starting next month.', type: 'Task', status: 'Done', priority: 'Medium', assignee: 'david.okafor@acme.com', reporter: 'priya.sharma@acme.com', labels: ['hardware', 'onboarding'], sprint: 'IT Sprint 8', points: 2, created: ago({ d: 12 }), updated: ago({ d: 2 }), resolution: 'Done', history: [{ by: 'david.okafor@acme.com', field: 'status', from: 'In Progress', to: 'Done', at: ago({ d: 2 }) }] });
  await issue({ key: 'IT-89', project: 'IT', summary: 'Okta group cleanup — remove leavers', description: 'Quarterly cleanup: remove deactivated users from Okta groups and SaaS apps.', type: 'Task', status: 'In Progress', priority: 'Medium', assignee: 'david.okafor@acme.com', reporter: 'david.okafor@acme.com', labels: ['okta', 'cleanup'], sprint: 'IT Sprint 8', points: 3, due: daysFromToday(3), created: ago({ d: 6 }), updated: ago({ d: 1 }) });
  await issue({ key: 'IT-90', project: 'IT', summary: 'VPN client certificate renewal', description: 'The corporate VPN client certificate expires in 30 days. Renew and push via MDM.', type: 'Task', status: 'To Do', priority: 'High', assignee: 'david.okafor@acme.com', reporter: 'david.okafor@acme.com', labels: ['network', 'security'], sprint: 'IT Sprint 8', points: 2, due: daysFromToday(6), created: ago({ d: 3 }), updated: ago({ d: 3 }) });
  await issue({ key: 'IT-91', project: 'IT', summary: 'Slack workspace: archive inactive channels', description: 'Archive channels with no activity for 12 months. Confirm with channel owners first.', type: 'Task', status: 'To Do', priority: 'Low', assignee: 'david.okafor@acme.com', reporter: 'david.okafor@acme.com', labels: ['saas', 'cleanup'], sprint: 'IT Sprint 8', points: 1, created: ago({ d: 2 }), updated: ago({ d: 2 }) });

  // ───────────────────────────── Calendar / Teams ─────────────────────────────
  console.log('→ Seeding calendar…');
  const events: Record<string, number> = {};
  async function event(o: {
    key: string; title: string; description?: string; location?: string; start: Date; end: Date; organizer: string;
    attendees?: { email: string; role?: string; response?: string }[]; online?: boolean; code?: string; status?: string;
  }) {
    const code = o.online ? (o.code || `m-${Math.random().toString(36).slice(2, 6)}-${Math.random().toString(36).slice(2, 6)}`) : null;
    const r = await db.query(
      `INSERT INTO cal_events (title, description, location, start_at, end_at, organizer_email, is_online, meeting_code, join_url, dial_in, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING id`,
      [o.title, o.description || '', o.location || '', o.start, o.end, o.organizer, Boolean(o.online), code, code ? `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3050'}/teams/${code}` : null, code ? `+1 555-0100,,${Math.floor(1000000 + Math.random() * 8999999)}#` : null, o.status || 'confirmed', ago({ d: 3 })],
    );
    const id = r.rows[0].id as number;
    events[o.key] = id;
    await db.query(`INSERT INTO cal_attendees (event_id, email, role, response, responded_at) VALUES ($1,$2,'organizer','accepted',$3)`, [id, o.organizer, ago({ d: 3 })]);
    for (const a of o.attendees || []) {
      if (a.email === o.organizer) continue;
      await db.query(`INSERT INTO cal_attendees (event_id, email, role, response, responded_at) VALUES ($1,$2,$3,$4,$5)`, [id, a.email, a.role || 'required', a.response || 'needsAction', a.response && a.response !== 'needsAction' ? ago({ d: 1 }) : null]);
    }
    return id;
  }
  await event({ key: 'eng-sync', title: 'Weekly Engineering Sync', description: 'Agenda: migration cutover readiness, checkout latency, SOC 2 evidence timeline, hiring.', start: dayAt(1, 10), end: dayAt(1, 10, 45), organizer: 'priya.sharma@acme.com', online: true, attendees: [{ email: 'alex.chen@acme.com', response: 'accepted' }, { email: 'marcus.johnson@acme.com', response: 'accepted' }, { email: 'sarah.kim@acme.com', response: 'accepted' }, { email: 'diego.morales@acme.com', response: 'tentative' }, { email: 'emily.zhang@acme.com', response: 'accepted' }, { email: 'lena.petrov@acme.com', role: 'optional' }] });
  await event({ key: 'go-nogo', title: 'Q4 Migration Cutover — Go/No-Go', description: 'Final readiness review before the cutover window.\n\nDecision items:\n1. Deploy freeze during Black Friday\n2. Rollback rehearsal sign-off\n3. Staffing and comms plan', start: dayAt(2, 14), end: dayAt(2, 15), organizer: 'alex.chen@acme.com', online: true, attendees: [{ email: 'priya.sharma@acme.com', response: 'accepted' }, { email: 'marcus.johnson@acme.com', response: 'accepted' }, { email: 'diego.morales@acme.com', response: 'accepted' }, { email: 'emily.zhang@acme.com', response: 'tentative' }, { email: 'sarah.kim@acme.com', response: 'accepted' }, { email: 'lena.petrov@acme.com', role: 'optional' }] });
  await event({ key: 'globex-call', title: 'Globex escalation call', description: 'Customer call to address security review blockers (RTO confirmation and SAML SSO).', start: dayAt(1, 9), end: dayAt(1, 9, 30), organizer: 'james.wilson@acme.com', online: true, attendees: [{ email: 'alex.chen@acme.com', response: 'needsAction' }, { email: 'sarah.kim@acme.com', response: 'accepted' }, { email: 'nina.patel@acme.com', response: 'accepted' }, { email: 'sofia.rossi@acme.com', response: 'accepted' }] });
  await event({ key: 'soc2-review', title: 'SOC 2 evidence review', description: 'Review access review sign-offs and MFA evidence before submitting to the auditor.', start: dayAt(3, 11), end: dayAt(3, 11, 45), organizer: 'lena.petrov@acme.com', online: true, attendees: [{ email: 'alex.chen@acme.com', response: 'needsAction' }, { email: 'david.okafor@acme.com', response: 'accepted' }, { email: 'hannah.lee@acme.com', response: 'accepted' }] });
  await event({ key: '1on1-priya', title: '1:1 Alex / Priya', start: dayAt(0, 16), end: dayAt(0, 16, 30), organizer: 'priya.sharma@acme.com', location: 'Teams / Singapore office 12F', online: true, attendees: [{ email: 'alex.chen@acme.com', response: 'accepted' }] });
  await event({ key: 'board-prep', title: 'Board update prep', description: 'Review the reliability section of the board deck.', start: dayAt(4, 15), end: dayAt(4, 16), organizer: 'alex.chen@acme.com', location: 'Zoom / Room 4B', attendees: [{ email: 'tom.becker@acme.com', response: 'accepted' }, { email: 'meera.nair@acme.com', response: 'tentative' }] });
  await event({ key: 'postmortem', title: 'Postmortem — Payments API SEV2', description: 'Blameless postmortem for the connection pool exhaustion incident.', start: dayAt(-1, 11), end: dayAt(-1, 12), organizer: 'diego.morales@acme.com', online: true, attendees: [{ email: 'marcus.johnson@acme.com', response: 'accepted' }, { email: 'priya.sharma@acme.com', response: 'accepted' }, { email: 'emily.zhang@acme.com', response: 'accepted' }] });
  await event({ key: 'sales-pipeline', title: 'Sales pipeline review', description: 'Weekly deal inspection — focus on Globex and Initech renewals.', start: dayAt(2, 9), end: dayAt(2, 10), organizer: 'james.wilson@acme.com', online: true, attendees: [{ email: 'sofia.rossi@acme.com', response: 'accepted' }, { email: 'nina.patel@acme.com', response: 'accepted' }, { email: 'meera.nair@acme.com', response: 'tentative' }] });
  await event({ key: 'hr-sync', title: 'People Ops weekly sync', start: dayAt(1, 15), end: dayAt(1, 15, 45), organizer: 'hannah.lee@acme.com', online: true, attendees: [{ email: 'meera.nair@acme.com', response: 'accepted' }] });
  await event({ key: 'design-review', title: 'Onboarding checklist design review', start: dayAt(3, 13), end: dayAt(3, 14), organizer: 'sarah.kim@acme.com', online: true, attendees: [{ email: 'emily.zhang@acme.com', response: 'needsAction' }, { email: 'nina.patel@acme.com', response: 'accepted' }] });
  await event({ key: 'lunch', title: 'Team lunch (Singapore)', start: dayAt(0, 12), end: dayAt(0, 13), organizer: 'priya.sharma@acme.com', location: 'Lawn @ Marina Bay', attendees: [{ email: 'alex.chen@acme.com', response: 'accepted' }, { email: 'emily.zhang@acme.com', response: 'accepted' }] });
  await event({ key: 'cancelled', title: 'Vendor demo — CloudScale (cancelled)', start: dayAt(1, 13), end: dayAt(1, 14), organizer: 'david.okafor@acme.com', online: true, status: 'cancelled', attendees: [{ email: 'alex.chen@acme.com', response: 'declined' }] });
  await event({ key: 'interview-debrief', title: 'Staff Engineer interview debrief', start: dayAt(2, 15), end: dayAt(2, 15, 45), organizer: 'hannah.lee@acme.com', online: true, attendees: [{ email: 'alex.chen@acme.com', response: 'needsAction' }, { email: 'priya.sharma@acme.com', response: 'accepted' }, { email: 'marcus.johnson@acme.com', response: 'accepted' }] });
  await event({ key: 'migration-window', title: 'Cloud migration cutover window', description: 'Production cutover window. Bridge stays open for the full window.', start: dayAt(3, 22), end: dayAt(4, 2), organizer: 'marcus.johnson@acme.com', online: true, attendees: [{ email: 'diego.morales@acme.com', response: 'accepted' }, { email: 'emily.zhang@acme.com', response: 'accepted' }, { email: 'priya.sharma@acme.com', response: 'tentative' }, { email: 'alex.chen@acme.com', response: 'needsAction' }] });

  const goNoGoId = events['go-nogo'];
  for (const m of [
    ['alex.chen@acme.com', 'Agenda is in the invite. Please review the runbook before the meeting — we need a decision on the Black Friday freeze.', ago({ h: 20 })],
    ['marcus.johnson@acme.com', 'Staffing is locked: Diego primary, Emily secondary, I will be incident commander on the bridge.', ago({ h: 18 })],
    ['diego.morales@acme.com', 'Rollback rehearsal passed (3m12s). I will share the staging numbers in the meeting.', ago({ h: 16 })],
    ['sarah.kim@acme.com', 'Comms plan draft is in OPS-150. I will walk through it.', ago({ h: 14 })],
  ] as const) {
    await db.query(`INSERT INTO cal_chat (event_id, author_email, body, created_at) VALUES ($1,$2,$3,$4)`, [goNoGoId, m[0], m[1], m[2]]);
  }
  const engSyncId = events['eng-sync'];
  for (const m of [
    ['priya.sharma@acme.com', 'Reminder: please add your updates to the agenda doc before the sync.', ago({ h: 10 })],
    ['emily.zhang@acme.com', 'I will demo the checkout latency numbers — staging p99 is 285ms.', ago({ h: 8 })],
  ] as const) {
    await db.query(`INSERT INTO cal_chat (event_id, author_email, body, created_at) VALUES ($1,$2,$3,$4)`, [engSyncId, m[0], m[1], m[2]]);
  }

  // ───────────────────────────── Slack-style chat ─────────────────────────────
  console.log('→ Seeding chat…');
  const channels: Record<string, number> = {};
  async function channel(name: string, topic: string, purpose: string, members: string[], by = 'alex.chen@acme.com') {
    const r = await db.query(`INSERT INTO chat_channels (name, topic, purpose, created_by, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [name, topic, purpose, by, ago({ d: 120 })]);
    const id = r.rows[0].id as number;
    channels[name] = id;
    for (const m of members) await db.query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2)`, [id, m]);
    return id;
  }
  await channel('general', 'Company-wide announcements and watercooler', 'Everyone belongs here', allEmails);
  await channel('engineering', 'Engineering team coordination', 'Build, ship, learn', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com', 'emily.zhang@acme.com', 'diego.morales@acme.com', 'sarah.kim@acme.com']);
  await channel('incidents', 'Active incident coordination', 'Declare, triage, resolve', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com', 'diego.morales@acme.com', 'emily.zhang@acme.com', 'lena.petrov@acme.com']);
  await channel('sales', 'Deal desk and pipeline chatter', 'Win together', ['james.wilson@acme.com', 'sofia.rossi@acme.com', 'nina.patel@acme.com', 'alex.chen@acme.com']);
  await channel('security', 'Security advisories and compliance', 'Stay compliant', ['lena.petrov@acme.com', 'david.okafor@acme.com', 'alex.chen@acme.com', 'priya.sharma@acme.com']);
  await channel('random', 'Non-work banter', 'Fun stuff', allEmails);
  await channel('it-help', 'IT support questions', 'Get unblocked', allEmails, 'david.okafor@acme.com');

  async function msg(channelName: string, author: string, body: string, at: Date, parentId?: number): Promise<number> {
    const r = await db.query(`INSERT INTO chat_messages (channel_id, author_email, body, parent_id, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [channels[channelName], author, body, parentId ?? null, at]);
    return r.rows[0].id as number;
  }
  await msg('general', 'meera.nair@acme.com', 'Good morning team 👋 Reminder: all-hands is this Friday at 09:00 SGT / 20:00 ET. We will cover Q4 results and the 2027 roadmap.', ago({ d: 2, h: 3 }));
  await msg('general', 'hannah.lee@acme.com', 'Benefits enrollment closes Friday! Check the email from People Ops for details.', ago({ d: 1, h: 7 }));
  const genThread = await msg('general', 'david.okafor@acme.com', 'Heads up: Okta + VPN maintenance this Sunday 02:00–05:00 UTC. Expect brief sign-in interruptions.', ago({ d: 1, h: 2 }));
  await msg('general', 'sofia.rossi@acme.com', 'Congrats to @nina.patel on the Globex pilot kickoff! 🎉', ago({ h: 5 }));
  await msg('general', 'alex.chen@acme.com', 'Thanks David — noted. I will add it to the migration comms plan.', ago({ h: 1, m: 30 }), genThread);

  await msg('engineering', 'priya.sharma@acme.com', 'Weekly sync agenda is posted. Please review the cutover runbook before tomorrow — link in the calendar invite.', ago({ d: 1, h: 3 }));
  const engThread = await msg('engineering', 'emily.zhang@acme.com', 'Checkout latency update: staging p99 is down to 285ms after the composite index + pricing cache. PR #4821 is ready for review 🙏', ago({ h: 22 }));
  await msg('engineering', 'marcus.johnson@acme.com', 'Great work Emily. Please attach a load test summary to the PR before we merge.', ago({ h: 20 }), engThread);
  await msg('engineering', 'emily.zhang@acme.com', 'Will do — running the 2x peak test now.', ago({ h: 19 }), engThread);
  await msg('engineering', 'diego.morales@acme.com', 'Rollback rehearsal passed: DNS failback 3m12s. Runbook updated to v2 in the Engineering Hub.', ago({ d: 2, h: 1 }));
  await msg('engineering', 'priya.sharma@acme.com', 'Amazing. Who is reviewing PR #4821?', ago({ h: 18 }));
  await msg('engineering', 'marcus.johnson@acme.com', 'I will take it this afternoon.', ago({ h: 17 }));

  await msg('incidents', 'diego.morales@acme.com', '🔴 SEV2 declared: elevated 5xx on payments API. Investigating — bridge open.', ago({ d: 4, h: 8, m: 5 }));
  await msg('incidents', 'diego.morales@acme.com', 'Root cause identified: DB connection pool exhaustion after a traffic spike. Raising pool limit and rolling restart.', ago({ d: 4, h: 7, m: 40 }));
  await msg('incidents', 'diego.morales@acme.com', '✅ Resolved. Error rate back to baseline. Postmortem scheduled tomorrow 11:00 (see calendar). Follow-up: OPS-148.', ago({ d: 4, h: 7 }));
  await msg('incidents', 'marcus.johnson@acme.com', 'Thanks Diego. Clean incident comms. Let us make sure the pool saturation alert is in place before cutover.', ago({ d: 4, h: 6, m: 30 }));

  await msg('sales', 'james.wilson@acme.com', 'Globex update: security review flagged two blockers (RTO confirmation + SAML SSO). Call with their procurement team tomorrow 09:00. @sarah.kim @alex.chen can one of you join?', ago({ h: 3, m: 20 }));
  await msg('sales', 'nina.patel@acme.com', 'I will be on the call. Their pilot start date is still holding if we clear these by end of month.', ago({ h: 3 }));
  await msg('sales', 'sofia.rossi@acme.com', 'Updated proposal is in Sales Enablement. 400 Enterprise seats, $142K year one.', ago({ h: 2, m: 30 }));
  await msg('sales', 'james.wilson@acme.com', 'Initech verbally agreed to renew — 250 seats, 2 years. Just need Alex\'s technical letter.', ago({ d: 1, h: 5 }));

  await msg('security', 'lena.petrov@acme.com', 'SOC 2 audit window starts in 3 weeks. Evidence deadline for access reviews is end of next week — managers, please complete your sign-offs.', ago({ h: 9, m: 30 }));
  await msg('security', 'david.okafor@acme.com', 'Privileged account list will be ready by Wednesday. MFA evidence is already in the audit folder.', ago({ h: 8 }));
  await msg('security', 'alex.chen@acme.com', 'I will remind the engineering managers today.', ago({ h: 7, m: 45 }));

  await msg('random', 'tom.becker@acme.com', 'Anyone else\'s coffee machine making a weird noise? Asking for a friend ☕', ago({ d: 1, h: 4 }));
  await msg('random', 'emily.zhang@acme.com', 'That is the new espresso machine. It is supposed to sound like that (probably).', ago({ d: 1, h: 3, m: 50 }));
  await msg('random', 'diego.morales@acme.com', 'Friday lunch at the hawker centre? 🌮', ago({ h: 6 }));

  await msg('it-help', 'sofia.rossi@acme.com', 'My laptop keeps asking for the VPN certificate after every reboot. Anyone else?', ago({ h: 10 }));
  await msg('it-help', 'david.okafor@acme.com', 'Known issue — the renewal is tracked in IT-90. Workaround: re-import the profile from the MDM portal. I will post here when the new cert is pushed.', ago({ h: 9, m: 20 }));
  await msg('it-help', 'tom.becker@acme.com', 'Printer on floor 3 is out of toner again. Raised REQ on ServiceNow.', ago({ h: 4 }));

  // DMs
  async function dm(a: string, b: string, messages: { from: string; body: string; at: Date }[]) {
    const [x, y] = [a, b].sort();
    const name = `dm-${x.split('@')[0]}-${y.split('@')[0]}`.toLowerCase();
    const r = await db.query(`INSERT INTO chat_channels (name, is_dm, created_by, created_at) VALUES ($1,true,$2,$3) RETURNING id`, [name, a, ago({ d: 30 })]);
    const id = r.rows[0].id as number;
    for (const e of [a, b]) await db.query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2)`, [id, e]);
    for (const m of messages) await db.query(`INSERT INTO chat_messages (channel_id, author_email, body, created_at) VALUES ($1,$2,$3,$4)`, [id, m.from, m.body, m.at]);
  }
  await dm('alex.chen@acme.com', 'priya.sharma@acme.com', [
    { from: 'priya.sharma@acme.com', body: 'Do you have 15 minutes today to align on the Go/No-Go decision?', at: ago({ h: 4 }) },
    { from: 'alex.chen@acme.com', body: 'Yes — after 15:00 SGT works. I will send an invite.', at: ago({ h: 3, m: 45 }) },
    { from: 'priya.sharma@acme.com', body: 'Perfect. Also, Globex needs a written RTO commitment — can we say < 5 minutes for the API tier post-cutover?', at: ago({ h: 3, m: 30 }) },
    { from: 'alex.chen@acme.com', body: 'Yes, once the API tier cutover is complete. I will phrase it carefully in the response to James.', at: ago({ h: 3, m: 15 }) },
  ]);
  await dm('alex.chen@acme.com', 'marcus.johnson@acme.com', [
    { from: 'marcus.johnson@acme.com', body: 'OPS-142 is blocked on your call about the Black Friday deploy freeze. Can I mark it as decided today?', at: ago({ h: 5, m: 10 }) },
    { from: 'alex.chen@acme.com', body: 'Let\'s discuss at the Go/No-Go. My inclination is to keep the freeze for customer-facing services only.', at: ago({ h: 4, m: 50 }) },
  ]);
  await dm('alex.chen@acme.com', 'james.wilson@acme.com', [
    { from: 'james.wilson@acme.com', body: 'Alex — can you join the Globex call tomorrow 09:00? We need an engineering voice on the RTO + SSO commitments.', at: ago({ h: 3, m: 5 }) },
    { from: 'alex.chen@acme.com', body: 'I got the invite, will accept shortly. Let\'s sync 15 minutes before.', at: ago({ h: 2, m: 50 }) },
  ]);

  // ───────────────────────────── Confluence-style docs ─────────────────────────────
  console.log('→ Seeding docs…');
  const spaces: Record<string, number> = {};
  for (const s of [
    ['ENG', 'Engineering', 'Engineering standards, architecture and operational guides.', '#0052cc'],
    ['SEC', 'Security & Compliance', 'Policies, audit evidence and security procedures.', '#de350b'],
    ['PEOP', 'People Ops', 'HR processes, onboarding and benefits.', '#00875a'],
    ['CS', 'Customer Success', 'Playbooks and customer-facing procedures.', '#6554c0'],
  ] as const) {
    const r = await db.query(`INSERT INTO doc_spaces (key, name, description, color, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [...s, ago({ d: 200 })]);
    spaces[s[0]] = r.rows[0].id;
  }
  const pages: Record<string, number> = {};
  async function page(key: string, space: string, title: string, body: string, author: string, updated: Date, opts: { parent?: string; status?: string; comments?: { by: string; body: string; at: Date }[]; oldVersions?: { title: string; body: string; by: string; at: Date }[] } = {}) {
    const version = 1 + (opts.oldVersions?.length ?? 0);
    const r = await db.query(
      `INSERT INTO doc_pages (space_id, parent_id, title, body, status, version, author_email, last_editor_email, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9) RETURNING id`,
      [spaces[space], opts.parent ? pages[opts.parent] : null, title, body, opts.status || 'current', version, author, ago({ d: 90 }), updated],
    );
    const id = r.rows[0].id as number;
    pages[key] = id;
    let v = 1;
    for (const ov of opts.oldVersions || []) {
      await db.query(`INSERT INTO doc_page_versions (page_id, version, title, body, author_email, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, v, ov.title, ov.body, ov.by, ov.at]);
      v++;
    }
    await db.query(`INSERT INTO doc_page_versions (page_id, version, title, body, author_email, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, version, title, body, author, updated]);
    for (const c of opts.comments || []) await db.query(`INSERT INTO doc_comments (page_id, author_email, body, created_at) VALUES ($1,$2,$3,$4)`, [id, c.by, c.body, c.at]);
  }
  await page('eng-home', 'ENG', 'Engineering Home', '# Engineering at Acme\n\nWelcome to the Engineering space. This is the front door for how we build and operate Acme Cloud.\n\n## Start here\n- **On-call Guide** — rotations, severity levels and escalation\n- **Release Process** — how changes reach production\n- **Architecture Decision Records** — significant technical decisions\n\n## Team norms\n- Every change ships behind a feature flag\n- Incidents are blameless; postmortems within 5 business days\n- Documentation lives next to the code and is reviewed like code\n', 'priya.sharma@acme.com', ago({ d: 4 }), { comments: [{ by: 'alex.chen@acme.com', body: 'Looks great. Let\'s add a link to the migration runbook once it is final.', at: ago({ d: 3 }) }] });
  await page('oncall', 'ENG', 'On-call Guide', '# On-call Guide\n\n## Rotation\nPrimary on-call changes every Monday at 09:00 local time. Secondary escalates after 10 minutes without acknowledgement.\n\n## Severity levels\n| Severity | Definition | Response |\n|---|---|---|\n| SEV1 | Customer-facing outage | Page immediately, open bridge |\n| SEV2 | Degraded service | Respond within 30 min |\n| SEV3 | Internal impact | Next business day |\n\n## Tools\n- PagerDuty for paging\n- Teams bridge for incident calls\n- Jira project `OPS` for incident records\n- ServiceNow for customer-visible incidents\n\n## Handover checklist\n1. Open incidents and their status\n2. Recent deploys and feature flag changes\n3. Noisy alerts and known false positives\n', 'marcus.johnson@acme.com', ago({ d: 10 }), { parent: 'eng-home', oldVersions: [{ title: 'On-call Guide', body: '# On-call Guide\n\nPrimary rotates weekly. Page on-call for SEV1/SEV2.\n', by: 'marcus.johnson@acme.com', at: ago({ d: 45 }) }] });
  await page('adr', 'ENG', 'Architecture Decision Records', '# Architecture Decision Records\n\n| ADR | Title | Status | Date |\n|---|---|---|---|\n| 001 | Multi-region active/active API tier | Accepted | 2026-11-18 |\n| 002 | Adopt Postgres 17 for primary datastore | Accepted | 2026-08-02 |\n| 003 | Replace bespoke feature flags with OpenFeature | Proposed | 2026-12-01 |\n\nFull ADR text is kept in the Engineering Hub SharePoint site under Architecture.\n', 'priya.sharma@acme.com', ago({ d: 5 }), { parent: 'eng-home' });
  await page('release', 'ENG', 'Release Process', '# Release Process\n\n## Branching\nTrunk-based development. Short-lived feature branches, squash merges to `main`.\n\n## Environments\n1. **Staging** — auto-deployed on merge\n2. **Production** — progressive rollout via feature flags (10% → 50% → 100%)\n\n## Change freeze\nDuring customer-facing freezes (e.g. Black Friday), only SEV1/SEV2 fixes may ship with VP Engineering approval.\n\n## Rollback\nRevert the merge commit or disable the feature flag. Target: rollback decision within 15 minutes of detection.\n', 'marcus.johnson@acme.com', ago({ d: 16 }), { parent: 'eng-home', comments: [{ by: 'emily.zhang@acme.com', body: 'Should we mention the new load-test gate before production rollout?', at: ago({ d: 14 }) }] });

  await page('sec-home', 'SEC', 'Security & Compliance Home', '# Security & Compliance\n\nAcme maintains SOC 2 Type II. This space holds policies, procedures and audit evidence references.\n\n## Quick links\n- SOC 2 Overview\n- Access Review Procedure\n- Incident Response Plan (SharePoint → Company Policies → Security)\n', 'lena.petrov@acme.com', ago({ d: 7 }));
  await page('soc2', 'SEC', 'SOC 2 Overview', '# SOC 2 Overview\n\n## Trust Services Criteria in scope\n- Security (Common Criteria CC1–CC9)\n- Availability (A1)\n\n## Audit timeline\n- **Fieldwork starts:** in 3 weeks\n- **Evidence deadline:** end of next week\n- **Report expected:** 8 weeks after fieldwork\n\n## Key controls\n- CC6.1 — Logical access is provisioned, reviewed quarterly and removed promptly\n- CC6.6 — MFA is enforced for all workforce SaaS applications\n- CC7.2 — Security events are monitored and triaged\n', 'lena.petrov@acme.com', ago({ d: 9 }), { parent: 'sec-home' });
  await page('access-review', 'SEC', 'Access Review Procedure', '# Access Review Procedure\n\n## Quarterly review\n1. Security exports the user access list from Okta and AWS IAM\n2. Managers receive a review task and must certify or revoke access within 5 business days\n3. Security records sign-offs as audit evidence\n\n## Joiner / mover / leaver\n- **Joiner:** access requested via ServiceNow, approved by manager, provisioned through Okta groups\n- **Mover:** role change triggers removal of previous group memberships\n- **Leaver:** all access revoked within 24 hours of termination\n', 'lena.petrov@acme.com', ago({ d: 2 }), { parent: 'sec-home', comments: [{ by: 'david.okafor@acme.com', body: 'I have added the Okta group naming convention to the IT runbook.', at: ago({ d: 1 }) }] });

  await page('handbook', 'PEOP', 'Employee Handbook (Summary)', '# Employee Handbook — Summary\n\n- Remote-first with hubs in Singapore, New York, London and Berlin\n- 25 days PTO + public holidays\n- Core collaboration hours: 10:00–15:00 local\n- Time off is requested in Workday\n\nThe full handbook lives in SharePoint → Company Policies → HR.\n', 'hannah.lee@acme.com', ago({ d: 20 }));
  await page('onboarding', 'PEOP', 'Onboarding Checklist', '# New Hire Onboarding Checklist\n\n## Before day one\n- [ ] HR creates the employee record in Workday\n- [ ] IT orders and images the laptop\n- [ ] Manager assigns an onboarding buddy\n\n## Day one\n- [ ] Activate Okta account and enrol MFA\n- [ ] Join Slack channels: #general, #it-help, team channel\n- [ ] Complete security awareness training\n\n## Week one\n- [ ] 1:1 with manager to agree 30/60/90 day goals\n- [ ] Ship a first small change (engineering) or shadow a customer call (CS/Sales)\n', 'hannah.lee@acme.com', ago({ d: 12 }), { status: 'draft', comments: [{ by: 'alex.chen@acme.com', body: 'Can we add "request production access via JIT" for engineers?', at: ago({ d: 5 }) }] });

  await page('globex', 'CS', 'Globex Onboarding Playbook', '# Globex Onboarding Playbook\n\n**Account owner:** Sofia Rossi (AE) · **CSM:** Nina Patel\n\n## Current status\nPilot blocked pending security review sign-off. Two open items:\n1. Written RTO confirmation (< 5 minutes failover)\n2. SAML SSO for the Globex tenant\n\n## Stakeholders\n- VP Procurement (economic buyer)\n- Director of IT Security (technical approver)\n- Pilot champion: Head of Operations\n\n## Next steps\n- Escalation call (see calendar)\n- Confirm SSO scope for pilot: metadata URL + certificate upload\n- Target signature: end of month\n', 'nina.patel@acme.com', ago({ h: 3 }), { oldVersions: [{ title: 'Globex Onboarding Playbook', body: '# Globex Onboarding Playbook\n\nPilot scheduled for next month. Security review in progress.\n', by: 'nina.patel@acme.com', at: ago({ d: 6 }) }], comments: [{ by: 'james.wilson@acme.com', body: 'Adding the call notes after tomorrow\'s escalation call.', at: ago({ h: 2 }) }] });
  await page('escalation', 'CS', 'Escalation Matrix', '# Escalation Matrix\n\n| Severity | First responder | Escalation (30 min) | Executive sponsor |\n|---|---|---|---|\n| SEV1 | On-call SRE | VP Engineering | CTO |\n| SEV2 | Support engineer | Engineering Manager | VP Engineering |\n| SEV3 | Support engineer | Team lead | — |\n\nCustomer-facing incidents must also have a ServiceNow incident linked to the Jira incident key.\n', 'nina.patel@acme.com', ago({ d: 25 }));

  // ───────────────────────────── ServiceNow-style ITSM ─────────────────────────────
  console.log('→ Seeding ITSM…');
  for (const g of [
    ['Service Desk', 'First-line support for all employees and customers', 'servicedesk@acme.com', 'david.okafor@acme.com'],
    ['Network Operations', 'Network, VPN and connectivity', 'netops@acme.com', 'david.okafor@acme.com'],
    ['Application Support', 'Production application issues', 'appsupport@acme.com', 'marcus.johnson@acme.com'],
    ['Security Operations', 'Security incidents and phishing reports', 'secops@acme.com', 'lena.petrov@acme.com'],
    ['HR Services', 'HR requests and onboarding', 'hrservices@acme.com', 'hannah.lee@acme.com'],
  ]) {
    await db.query(`INSERT INTO itsm_groups (name, description, email, manager_email) VALUES ($1,$2,$3,$4)`, g);
  }
  async function ticket(o: { type: string; short: string; desc: string; category: string; priority: string; state: string; requester: string; assignee?: string; group?: string; created: Date; updated: Date; resolved?: Date | null; notes?: string; comments?: { by: string; body: string; at: Date; work?: boolean }[] }) {
    const temp = `tmp-${Math.random().toString(36).slice(2)}`;
    const slaHours: Record<string, number> = { P1: 4, P2: 8, P3: 24, P4: 72 };
    const r = await db.query(
      `INSERT INTO itsm_tickets (number, type, short_description, description, category, priority, state, requester_email, assignee_email, assignment_group, created_at, updated_at, resolved_at, sla_due_at, resolution_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [temp, o.type, o.short, o.desc, o.category, o.priority, o.state, o.requester, o.assignee ?? null, o.group ?? null, o.created, o.updated, o.resolved ?? null, new Date(o.created.getTime() + slaHours[o.priority] * 3600_000), o.notes ?? null],
    );
    const id = r.rows[0].id as number;
    const prefix = o.type === 'incident' ? 'INC' : o.type === 'request' ? 'REQ' : 'CHG';
    const number = `${prefix}${String(id).padStart(7, '0')}`;
    await db.query(`UPDATE itsm_tickets SET number = $1 WHERE id = $2`, [number, id]);
    for (const c of o.comments || []) await db.query(`INSERT INTO itsm_comments (ticket_number, author_email, body, is_work_note, created_at) VALUES ($1,$2,$3,$4,$5)`, [number, c.by, c.body, Boolean(c.work), c.at]);
    return number;
  }
  await ticket({ type: 'incident', short: 'Production payments API returning 5xx errors', desc: 'Customers reported failed checkout attempts. Error rate peaked at 2.3% for 29 minutes. Root cause: DB connection pool exhaustion after a traffic spike.', category: 'Application', priority: 'P1', state: 'Resolved', requester: 'nina.patel@acme.com', assignee: 'diego.morales@acme.com', group: 'Application Support', created: ago({ d: 4, h: 8, m: 10 }), updated: ago({ d: 4, h: 7 }), resolved: ago({ d: 4, h: 7 }), notes: 'Mitigated by increasing the connection pool limit and performing a rolling restart. Jira follow-up: OPS-148.', comments: [{ by: 'diego.morales@acme.com', body: 'Bridge opened, rolling restart in progress.', at: ago({ d: 4, h: 7, m: 40 }), work: true }, { by: 'diego.morales@acme.com', body: 'Error rate back to baseline. Resolving incident.', at: ago({ d: 4, h: 7 }), work: true }] });
  await ticket({ type: 'incident', short: 'VPN authentication failing for remote users in EU region', desc: 'Multiple users in Europe cannot authenticate to the corporate VPN. Certificate validation error 0x8007274D. Suspected expired intermediate certificate.', category: 'Network', priority: 'P2', state: 'In Progress', requester: 'sofia.rossi@acme.com', assignee: 'david.okafor@acme.com', group: 'Network Operations', created: ago({ h: 6 }), updated: ago({ h: 2 }), comments: [{ by: 'david.okafor@acme.com', body: 'Reproduced in the lab. Pushing a new intermediate certificate to the VPN gateway; ETA 2 hours.', at: ago({ h: 2 }), work: true }] });
  await ticket({ type: 'incident', short: 'Email delivery delays for external recipients', desc: 'Messages to external domains are delayed by 10–20 minutes. Mail queue on relay-02 is backing up.', category: 'Email', priority: 'P2', state: 'In Progress', requester: 'hannah.lee@acme.com', assignee: 'david.okafor@acme.com', group: 'Service Desk', created: ago({ h: 3 }), updated: ago({ h: 1, m: 20 }), comments: [{ by: 'david.okafor@acme.com', body: 'Restarting the transport service on relay-02 and monitoring queue depth.', at: ago({ h: 1, m: 20 }), work: true }] });
  await ticket({ type: 'incident', short: 'Suspicious phishing email reported by multiple employees', desc: 'Email claiming to be from "Account Security" asking users to confirm their password. Sender domain is external. Two users clicked the link.', category: 'Security', priority: 'P2', state: 'In Progress', requester: 'lena.petrov@acme.com', assignee: 'lena.petrov@acme.com', group: 'Security Operations', created: ago({ h: 8 }), updated: ago({ h: 5 }), comments: [{ by: 'lena.petrov@acme.com', body: 'Message purged from all mailboxes. Clicked users forced to reset passwords and enrolled in refresher training.', at: ago({ h: 5 }), work: true }] });
  await ticket({ type: 'incident', short: 'Shared drive access denied after department transfer', desc: 'User transferred from Sales to Finance and can no longer open the Finance Shared site.', category: 'Access', priority: 'P3', state: 'On Hold', requester: 'tom.becker@acme.com', assignee: 'david.okafor@acme.com', group: 'Service Desk', created: ago({ d: 2 }), updated: ago({ d: 1 }), comments: [{ by: 'david.okafor@acme.com', body: 'Waiting on manager confirmation for the Finance-Readers group.', at: ago({ d: 1 }), work: true }] });
  await ticket({ type: 'incident', short: 'Checkout latency above 2s for EU customers', desc: 'APM alerts show p95 checkout latency of 2.4s for EU tenants since this morning.', category: 'Application', priority: 'P2', state: 'New', requester: 'sarah.kim@acme.com', assignee: 'diego.morales@acme.com', group: 'Application Support', created: ago({ h: 1 }), updated: ago({ h: 1 }) });
  await ticket({ type: 'request', short: 'New laptop for incoming backend engineer', desc: 'Requesting a MacBook Pro 14" for a new backend engineer starting in two weeks.', category: 'Hardware', priority: 'P3', state: 'In Progress', requester: 'priya.sharma@acme.com', assignee: 'david.okafor@acme.com', group: 'Service Desk', created: ago({ d: 3 }), updated: ago({ d: 1 }), comments: [{ by: 'david.okafor@acme.com', body: 'Ordered. Expected delivery in 5 business days.', at: ago({ d: 1 }), work: true }] });
  await ticket({ type: 'request', short: 'Okta group membership: Finance-Readers', desc: 'Add tom.becker@acme.com to the Finance-Readers group.', category: 'Access', priority: 'P4', state: 'Resolved', requester: 'tom.becker@acme.com', assignee: 'david.okafor@acme.com', group: 'Service Desk', created: ago({ d: 5 }), updated: ago({ d: 4 }), resolved: ago({ d: 4 }), notes: 'Group membership granted and verified with the requester.' });
  await ticket({ type: 'request', short: 'Install design software on marketing laptop', desc: 'Request for Figma desktop and Adobe Creative Cloud.', category: 'Software', priority: 'P4', state: 'Resolved', requester: 'hannah.lee@acme.com', assignee: 'david.okafor@acme.com', group: 'Service Desk', created: ago({ d: 7 }), updated: ago({ d: 6 }), resolved: ago({ d: 6 }), notes: 'Installed via MDM self-service portal.' });
  await ticket({ type: 'request', short: 'New starter access bundle — Sales', desc: 'Access bundle for a new Account Executive starting next Monday: Okta, Slack, Salesforce, SharePoint Sales site.', category: 'Access', priority: 'P3', state: 'New', requester: 'james.wilson@acme.com', group: 'Service Desk', created: ago({ h: 5 }), updated: ago({ h: 5 }) });
  await ticket({ type: 'change', short: 'Approve cloud migration cutover change request', desc: 'Change record for the production cutover of the Acme Cloud platform. Requires CTO approval as change manager before the Go/No-Go meeting.', category: 'Maintenance', priority: 'P3', state: 'New', requester: 'marcus.johnson@acme.com', assignee: 'alex.chen@acme.com', group: 'Application Support', created: ago({ h: 7 }), updated: ago({ h: 7 }), comments: [{ by: 'marcus.johnson@acme.com', body: 'Runbook v2 attached in the Engineering Hub. Rollback rehearsed in staging (3m12s).', at: ago({ h: 7 }), work: true }] });
  await ticket({ type: 'change', short: 'Deploy checkout latency fix behind feature flag', desc: 'Roll out the composite index and pricing cache changes to production behind flag checkout.latency_v2. Change window: 14:00–16:00 SGT.', category: 'Application', priority: 'P3', state: 'New', requester: 'emily.zhang@acme.com', assignee: 'marcus.johnson@acme.com', group: 'Application Support', created: ago({ d: 1 }), updated: ago({ d: 1 }) });
  await ticket({ type: 'change', short: 'Okta + VPN gateway maintenance window', desc: 'Scheduled maintenance on Sunday 02:00–05:00 UTC. Upgrade Okta tenant and rotate VPN gateway certificates.', category: 'Maintenance', priority: 'P4', state: 'Closed', requester: 'david.okafor@acme.com', assignee: 'david.okafor@acme.com', group: 'Network Operations', created: ago({ d: 4, h: 2 }), updated: ago({ d: 2 }), resolved: ago({ d: 2 }), notes: 'Completed successfully with 4 minutes of sign-in interruption.' });

  // ───────────────────────────── Workday-style HR ─────────────────────────────
  console.log('→ Seeding HR…');
  async function timeOff(emp: string, type: string, start: string, end: string, days: number, status: string, approver: string, reason: string, created: Date, note?: string) {
    await db.query(
      `INSERT INTO hr_time_off (employee_email, type, start_date, end_date, days, status, approver_email, reason, created_at, decided_at, decision_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [emp, type, start, end, days, status, approver, reason, created, status === 'pending' ? null : ago({ d: 1 }), note ?? null],
    );
  }
  await timeOff('priya.sharma@acme.com', 'PTO', daysFromToday(12), daysFromToday(16), 5, 'pending', 'alex.chen@acme.com', 'Family holiday in Bali — handover doc shared with Marcus.', ago({ d: 1, h: 5 }));
  await timeOff('david.okafor@acme.com', 'Training', daysFromToday(20), daysFromToday(21), 2, 'pending', 'alex.chen@acme.com', 'AWS Advanced Networking certification course.', ago({ d: 2, h: 3 }));
  await timeOff('lena.petrov@acme.com', 'PTO', daysFromToday(8), daysFromToday(9), 2, 'pending', 'alex.chen@acme.com', 'Long weekend — will be offline, SOC 2 evidence already uploaded.', ago({ h: 8 }));
  await timeOff('emily.zhang@acme.com', 'PTO', daysFromToday(6), daysFromToday(7), 2, 'pending', 'marcus.johnson@acme.com', 'Moving apartments.', ago({ d: 1, h: 2 }));
  await timeOff('diego.morales@acme.com', 'Sick', daysFromToday(0), daysFromToday(0), 1, 'approved', 'marcus.johnson@acme.com', 'Flu — working half day if needed for cutover.', ago({ h: 9 }), 'Get well soon.');
  await timeOff('sarah.kim@acme.com', 'PTO', daysFromToday(18), daysFromToday(22), 5, 'approved', 'alex.chen@acme.com', 'Visiting family in Seoul.', ago({ d: 6 }), 'Approved — please brief Nina on Globex before you go.');
  await timeOff('tom.becker@acme.com', 'PTO', daysFromToday(-5), daysFromToday(-3), 3, 'approved', 'robert.liu@acme.com', 'Short break after month-end close.', ago({ d: 12 }));
  await timeOff('sofia.rossi@acme.com', 'Unpaid', daysFromToday(25), daysFromToday(32), 6, 'rejected', 'james.wilson@acme.com', 'Extended travel during Globex signature window.', ago({ d: 4 }), 'Please reschedule after the Globex renewal closes.');
  await timeOff('marcus.johnson@acme.com', 'PTO', daysFromToday(30), daysFromToday(34), 5, 'pending', 'alex.chen@acme.com', 'Camping trip with family.', ago({ d: 3 }));
  await timeOff('hannah.lee@acme.com', 'PTO', daysFromToday(2), daysFromToday(2), 1, 'approved', 'meera.nair@acme.com', 'Personal day.', ago({ d: 5 }));

  // ───────────────────────────── Salesforce-style CRM ─────────────────────────────
  console.log('→ Seeding CRM…');
  const accounts: Record<string, number> = {};
  for (const a of [
    ['Globex Corporation', 'Technology', 'https://globex.example', 5200, 820000000, 'sofia.rossi@acme.com', 'Customer', 'United States', '+1-415-555-0199'],
    ['Initech', 'Financial Services', 'https://initech.example', 850, 120000000, 'james.wilson@acme.com', 'Customer', 'United States', '+1-212-555-0188'],
    ['Umbrella Health', 'Healthcare', 'https://umbrellahealth.example', 12000, 2400000000, 'sofia.rossi@acme.com', 'Customer', 'United Kingdom', '+44-20-5550-0177'],
    ['Stark Logistics', 'Transportation', 'https://starklogistics.example', 3400, 610000000, 'james.wilson@acme.com', 'Customer', 'Germany', '+49-30-5550-0166'],
    ['Wayne Manufacturing', 'Manufacturing', 'https://waynemfg.example', 9800, 1900000000, 'sofia.rossi@acme.com', 'Customer', 'United States', '+1-312-555-0155'],
    ['Pied Piper', 'Technology', 'https://piedpiper.example', 60, 8000000, 'james.wilson@acme.com', 'Prospect', 'United States', '+1-650-555-0144'],
  ] as const) {
    const r = await db.query(
      `INSERT INTO crm_accounts (name, industry, website, employees, annual_revenue, owner_email, type, billing_country, phone, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [...a, ago({ d: 300 })],
    );
    accounts[a[0]] = r.rows[0].id;
  }
  for (const c of [
    ['Globex Corporation', 'Hank Scorpio', 'VP of Procurement', 'h.scorpio@globex.example', '+1-415-555-0100', 'sofia.rossi@acme.com'],
    ['Globex Corporation', 'Maggie Simpson', 'Director of IT Security', 'm.simpson@globex.example', '+1-415-555-0101', 'sofia.rossi@acme.com'],
    ['Initech', 'Bill Lumbergh', 'CFO', 'b.lumbergh@initech.example', '+1-212-555-0120', 'james.wilson@acme.com'],
    ['Initech', 'Peter Gibbons', 'IT Manager', 'p.gibbons@initech.example', '+1-212-555-0121', 'james.wilson@acme.com'],
    ['Umbrella Health', 'Alice Wong', 'Chief Information Officer', 'a.wong@umbrellahealth.example', '+44-20-5550-0130', 'sofia.rossi@acme.com'],
    ['Stark Logistics', 'Klaus Weber', 'Head of IT', 'k.weber@starklogistics.example', '+49-30-5550-0140', 'james.wilson@acme.com'],
    ['Wayne Manufacturing', 'Lucius Fox', 'CTO', 'l.fox@waynemfg.example', '+1-312-555-0150', 'sofia.rossi@acme.com'],
    ['Pied Piper', 'Richard Hendricks', 'CEO', 'richard@piedpiper.example', '+1-650-555-0160', 'james.wilson@acme.com'],
  ] as const) {
    await db.query(`INSERT INTO crm_contacts (account_id, name, title, email, phone, owner_email) VALUES ($1,$2,$3,$4,$5,$6)`, [accounts[c[0]], ...c.slice(1)]);
  }
  for (const l of [
    ['Laura Palmer', 'Twin Peaks Analytics', 'COO', 'laura@twinpeaks.example', '+1-206-555-0101', 'Web', 'Qualified', 'Hot', 'james.wilson@acme.com', 'Evaluating us against a legacy BI vendor. Wants multi-region data residency.'],
    ['Eliot Alderson', 'Allsafe Security', 'CTO', 'eliot@allsafe.example', '+1-212-555-0102', 'Referral', 'Contacted', 'Warm', 'sofia.rossi@acme.com', 'Referred by Initech. Interested in SSO and audit logs.'],
    ['Don Draper', 'Sterling Cooper', 'Creative Director', 'don@sterlingcooper.example', '+1-212-555-0103', 'Event', 'New', 'Warm', 'sofia.rossi@acme.com', 'Met at SaaSCon. Wants a marketing-focused demo.'],
    ['Walter White', 'Heisenberg Labs', 'Head of R&D', 'walter@heisenberg.example', '+1-505-555-0104', 'Web', 'New', 'Cold', 'james.wilson@acme.com', 'Downloaded the pricing sheet.'],
    ['Miranda Priestly', 'Runway Media', 'Editor-in-Chief', 'miranda@runway.example', '+1-212-555-0105', 'Partner', 'Unqualified', 'Cold', 'james.wilson@acme.com', 'Budget is below our Starter tier.'],
    ['Tony Stark', 'Stark Industries', 'CEO', 'tony@starkindustries.example', '+1-310-555-0106', 'Event', 'Qualified', 'Hot', 'sofia.rossi@acme.com', 'Expansion opportunity for 2,000 seats. Wants active/active deployment.'],
    ['Phoebe Buffay', 'Central Perk', 'Owner', 'phoebe@centralperk.example', '+1-212-555-0107', 'Web', 'Contacted', 'Warm', 'james.wilson@acme.com', 'Small team, may start with Starter plan.'],
  ] as const) {
    await db.query(
      `INSERT INTO crm_leads (name, company, title, email, phone, source, status, rating, owner_email, notes, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [...l, ago({ d: 20 }), ago({ d: 2 })],
    );
  }
  for (const o of [
    ['Globex Enterprise renewal + expansion', 'Globex Corporation', 'Negotiation/Review', 142000, daysFromToday(14), 80, 'sofia.rossi@acme.com', 'Renewal', 'Security review sign-off and SAML SSO for pilot'],
    ['Umbrella Health — multi-year platform deal', 'Umbrella Health', 'Proposal/Price Quote', 320000, daysFromToday(25), 70, 'sofia.rossi@acme.com', 'Outbound', 'Send security questionnaire responses and reference call'],
    ['Stark Logistics — EU data residency add-on', 'Stark Logistics', 'Needs Analysis', 86000, daysFromToday(40), 30, 'james.wilson@acme.com', 'Partner', 'Technical discovery with their Head of IT'],
    ['Initech renewal — 250 seats', 'Initech', 'Negotiation/Review', 96000, daysFromToday(10), 80, 'james.wilson@acme.com', 'Renewal', 'Send technical SLA letter for signature'],
    ['Wayne Manufacturing — expansion 1,500 seats', 'Wayne Manufacturing', 'Qualification', 410000, daysFromToday(60), 20, 'sofia.rossi@acme.com', 'Event', 'Confirm budget owner and procurement timeline'],
    ['Pied Piper — Starter annual', 'Pied Piper', 'Prospecting', 12000, daysFromToday(45), 10, 'james.wilson@acme.com', 'Web', 'Schedule discovery call'],
    ['Stark Logistics — premium support uplift', 'Stark Logistics', 'Value Proposition', 24000, daysFromToday(35), 40, 'james.wilson@acme.com', 'Outbound', 'Share support SLA comparison'],
    ['Umbrella Health — analytics add-on', 'Umbrella Health', 'Closed Won', 48000, daysFromToday(-12), 100, 'sofia.rossi@acme.com', 'Outbound', 'Kickoff scheduled'],
    ['Pied Piper — enterprise pilot', 'Pied Piper', 'Closed Lost', 60000, daysFromToday(-20), 0, 'james.wilson@acme.com', 'Web', 'Chose competitor on price'],
    ['Wayne Manufacturing — security module', 'Wayne Manufacturing', 'Closed Won', 75000, daysFromToday(-40), 100, 'sofia.rossi@acme.com', 'Event', 'Handed to Customer Success'],
  ] as const) {
    await db.query(
      `INSERT INTO crm_opportunities (name, account_id, stage, amount, close_date, probability, owner_email, lead_source, next_step, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [o[0], accounts[o[1]], o[2], o[3], o[4], o[5], o[6], o[7], o[8], ago({ d: 45 }), ago({ d: o[2].startsWith('Closed') ? 12 : 2 })],
    );
  }
  for (const a of [
    ['Follow up on Globex security review', 'Call', daysFromToday(0), 'Open', 'Opportunity', 1, 'james.wilson@acme.com', 'Align on RTO wording and SSO pilot scope before the call.'],
    ['Send Initech technical SLA letter', 'Email', daysFromToday(-1), 'Open', 'Opportunity', 4, 'james.wilson@acme.com', 'Draft is in Sales Enablement; needs CTO signature.'],
    ['Umbrella Health reference call', 'Meeting', daysFromToday(3), 'Open', 'Opportunity', 2, 'sofia.rossi@acme.com', 'Coordinate with Initech as reference customer.'],
    ['Qualify Stark Logistics budget', 'Task', daysFromToday(2), 'Open', 'Opportunity', 3, 'james.wilson@acme.com', 'Ask about FY27 budget cycle.'],
    ['Send proposal to Wayne Manufacturing', 'Task', daysFromToday(5), 'Open', 'Account', 5, 'sofia.rossi@acme.com', ''],
    ['Discovery call with Pied Piper', 'Call', daysFromToday(-2), 'Completed', 'Account', 6, 'james.wilson@acme.com', 'Good first conversation; follow up with Starter quote.'],
    ['Confirm Laura Palmer demo', 'Email', daysFromToday(1), 'Open', 'Lead', 1, 'james.wilson@acme.com', 'Demo of multi-region deployment.'],
  ] as const) {
    await db.query(
      `INSERT INTO crm_activities (subject, type, due_date, status, related_to_type, related_to_id, owner_email, notes, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...a, ago({ d: 4 })],
    );
  }

  // ───────────────────────────── Okta-style identity ─────────────────────────────
  console.log('→ Seeding identity…');
  const groups: Record<string, number> = {};
  for (const g of [
    ['Everyone', 'All active employees', allEmails],
    ['Engineering', 'All engineering teams', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com', 'emily.zhang@acme.com', 'diego.morales@acme.com']],
    ['Engineering-Managers', 'Engineering people managers', ['priya.sharma@acme.com', 'marcus.johnson@acme.com']],
    ['Security', 'Security and compliance team', ['lena.petrov@acme.com', 'alex.chen@acme.com']],
    ['IT-Admins', 'IT administrators with elevated access', ['david.okafor@acme.com', 'alex.chen@acme.com']],
    ['Sales', 'Sales and customer success', ['james.wilson@acme.com', 'sofia.rossi@acme.com', 'nina.patel@acme.com']],
    ['People', 'HR business partners', ['hannah.lee@acme.com']],
    ['Finance', 'Finance team', ['robert.liu@acme.com', 'tom.becker@acme.com']],
    ['Leaders', 'Executive leadership team', ['meera.nair@acme.com', 'alex.chen@acme.com', 'robert.liu@acme.com', 'priya.sharma@acme.com', 'james.wilson@acme.com', 'hannah.lee@acme.com']],
  ] as const) {
    const r = await db.query(`INSERT INTO idn_groups (name, description, created_at) VALUES ($1,$2,$3) RETURNING id`, [g[0], g[1], ago({ d: 200 })]);
    groups[g[0]] = r.rows[0].id;
    for (const m of g[2]) await db.query(`INSERT INTO idn_group_members (group_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [r.rows[0].id, m]);
  }
  const apps: Record<string, number> = {};
  for (const a of [
    ['Amazon Web Services', 'AWS', 'Infrastructure', 'SAML 2.0', 'https://acme.signin.aws.amazon.com/console'],
    ['Jira Cloud', 'Jira', 'Project Management', 'SAML 2.0', 'https://acme.atlassian.net'],
    ['Confluence Cloud', 'Confluence', 'Documentation', 'SAML 2.0', 'https://acme.atlassian.net/wiki'],
    ['SharePoint Online', 'SharePoint', 'Content', 'WS-Federation', 'https://acme.sharepoint.com'],
    ['Slack', 'Slack', 'Communication', 'SAML 2.0', 'https://acme.slack.com'],
    ['Salesforce', 'Salesforce', 'CRM', 'SAML 2.0', 'https://acme.lightning.force.com'],
    ['ServiceNow', 'ServiceNow', 'IT Service Management', 'SAML 2.0', 'https://acme.service-now.com'],
    ['Workday', 'Workday', 'HR', 'SAML 2.0', 'https://acme.myworkday.com'],
    ['GitHub Enterprise', 'GitHub', 'Developer Tools', 'OIDC', 'https://github.acme.com'],
    ['Zoom', 'Zoom', 'Communication', 'SAML 2.0', 'https://acme.zoom.us'],
  ] as const) {
    const r = await db.query(`INSERT INTO idn_apps (name, label, category, sso_type, sign_on_url, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [...a, ago({ d: 180 })]);
    apps[a[0]] = r.rows[0].id;
  }
  async function assign(app: string, type: string, target: string) {
    await db.query(`INSERT INTO idn_app_assignments (app_id, target_type, target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [apps[app], type, target]);
  }
  for (const [app, grp] of [
    ['Jira Cloud', 'Everyone'], ['Confluence Cloud', 'Everyone'], ['SharePoint Online', 'Everyone'], ['Slack', 'Everyone'], ['Zoom', 'Everyone'], ['Workday', 'Everyone'], ['ServiceNow', 'Everyone'],
    ['Amazon Web Services', 'Engineering'], ['Amazon Web Services', 'IT-Admins'], ['GitHub Enterprise', 'Engineering'], ['GitHub Enterprise', 'IT-Admins'],
    ['Salesforce', 'Sales'], ['Salesforce', 'Leaders'], ['ServiceNow', 'IT-Admins'], ['Workday', 'People'], ['Workday', 'Leaders'],
  ] as const) await assign(app, 'group', grp);
  for (const [app, user] of [
    ['Salesforce', 'alex.chen@acme.com'], ['ServiceNow', 'alex.chen@acme.com'], ['Workday', 'alex.chen@acme.com'], ['Salesforce', 'meera.nair@acme.com'], ['Workday', 'hannah.lee@acme.com'], ['Workday', 'tom.becker@acme.com'],
  ] as const) await assign(app, 'user', user);

  for (const e of [
    ['user.session.start', 'alex.chen@acme.com', 'alex.chen@acme.com', 'SUCCESS', ago({ m: 25 })],
    ['user.authentication.auth_via_mfa', 'alex.chen@acme.com', 'alex.chen@acme.com', 'SUCCESS', ago({ m: 24 })],
    ['user.session.start', 'priya.sharma@acme.com', 'priya.sharma@acme.com', 'SUCCESS', ago({ h: 2 })],
    ['user.session.start', 'james.wilson@acme.com', 'james.wilson@acme.com', 'SUCCESS', ago({ h: 3 })],
    ['user.authentication.auth_via_mfa', 'sofia.rossi@acme.com', 'sofia.rossi@acme.com', 'FAILURE', ago({ h: 5 })],
    ['application.user_membership.add', 'david.okafor@acme.com', 'Finance-Readers:tom.becker@acme.com', 'SUCCESS', ago({ d: 4 })],
    ['group.user_membership.add', 'hannah.lee@acme.com', 'Sales:sofia.rossi@acme.com', 'SUCCESS', ago({ d: 2 })],
    ['user.lifecycle.suspend', 'david.okafor@acme.com', 'contractor1@acme.com', 'SUCCESS', ago({ d: 6 })],
    ['policy.evaluate_sign_on', 'lena.petrov@acme.com', 'SharePoint Online', 'SUCCESS', ago({ d: 1, h: 3 })],
    ['user.session.start', 'tom.becker@acme.com', 'tom.becker@acme.com', 'SUCCESS', ago({ d: 1, h: 5 })],
  ] as const) {
    await db.query(`INSERT INTO idn_events (event_type, actor_email, target, outcome, ip, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [e[0], e[1], e[2], e[3], `10.${Math.floor(Math.random() * 200) + 10}.${Math.floor(Math.random() * 200) + 10}.${Math.floor(Math.random() * 200) + 10}`, e[4]]);
  }

  // ───────────────────────────── Training (LMS) ─────────────────────────────
  console.log('→ Seeding training…');
  const trainerDefs: [string, string, string, number, string][] = [
    ['priya.sharma@acme.com', 'master_trainer', 'Engineering Leadership & Cloud Architecture', 12, 'VP of Engineering. Leads the Fresher Software Engineering bootcamp and the cloud architecture curriculum.'],
    ['marcus.johnson@acme.com', 'master_trainer', 'Platform Engineering & SRE', 9, 'Engineering Manager, Platform. Designs OJT rotations for SRE and platform engineers.'],
    ['lena.petrov@acme.com', 'master_trainer', 'Security, Risk & Compliance', 7, 'Security Engineer. Owns the annual information security & compliance curriculum.'],
    ['james.wilson@acme.com', 'master_trainer', 'Enterprise Sales & Negotiation', 11, 'Director of Sales. Coaches consultative selling and account planning.'],
    ['hannah.lee@acme.com', 'master_trainer', 'Professional Skills & Agile Ways of Working', 6, 'HR Business Partner and certified agile coach.'],
    ['david.okafor@acme.com', 'master_trainer', 'IT Service Management', 8, 'IT Support Manager. Runs the IT service desk OJT program.'],
    ['emily.zhang@acme.com', 'trainer_officer', 'Engineering Programs Coordination', 4, 'Senior Backend Engineer and trainer officer for engineering cohorts.'],
    ['sarah.kim@acme.com', 'trainer_officer', 'Product & Business Programs', 5, 'Product Manager coordinating product and business curricula.'],
    ['nina.patel@acme.com', 'trainer_officer', 'Customer & Sales Enablement', 4, 'Customer Success Manager coordinating sales and customer success programs.'],
  ];
  for (const t of trainerDefs) {
    await db.query(`INSERT INTO trn_trainers (email, trainer_role, specialization, years_experience, bio) VALUES ($1,$2,$3,$4,$5)`, t);
  }

  const courseExams: Record<string, { id: number; pass: number; max: number; title: string }[]> = {};
  async function seedCourse(c: { code: string; title: string; description: string; audience: string; category: string; hours: number; status?: string; by: string; createdAt: Date; exams: { title: string; kind: string; weight: number; pass: number; max?: number; duration?: number; instructions?: string }[] }) {
    const r = await db.query(
      `INSERT INTO trn_courses (code, title, description, audience, category, duration_hours, status, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
      [c.code, c.title, c.description, c.audience, c.category, c.hours, c.status || 'active', c.by, c.createdAt],
    );
    const id = r.rows[0].id as number;
    courseExams[c.code] = [];
    let seq = 0;
    for (const e of c.exams) {
      seq++;
      const er = await db.query(
        `INSERT INTO trn_exams (course_id, title, kind, sequence_no, weight, max_score, pass_score, duration_minutes, instructions, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id`,
        [id, e.title, e.kind, seq, e.weight, e.max ?? 100, e.pass, e.duration ?? 60, e.instructions || '', c.createdAt],
      );
      courseExams[c.code].push({ id: er.rows[0].id, pass: e.pass, max: e.max ?? 100, title: e.title });
    }
  }

  const classInfo: Record<string, { id: number; courseCode: string }> = {};
  async function seedClass(k: { code: string; name: string; course: string; status: string; start: string; end: string; mode: string; location: string; maxSeats: number; master: string; officer: string; by: string }) {
    const r = await db.query(
      `INSERT INTO trn_classes (code, name, course_id, status, start_date, end_date, mode, location, max_seats, master_trainer_email, trainer_officer_email, created_by)
       VALUES ($1,$2,(SELECT id FROM trn_courses WHERE code = $3),$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [k.code, k.name, k.course, k.status, k.start, k.end, k.mode, k.location, k.maxSeats, k.master, k.officer, k.by],
    );
    classInfo[k.code] = { id: r.rows[0].id, courseCode: k.course };
  }
  const enrollments: { id: number; classCode: string; email: string; courseCode: string }[] = [];
  async function seedEnroll(classCode: string, email: string, traineeType: string, at: Date) {
    const info = classInfo[classCode];
    const r = await db.query(
      `INSERT INTO trn_enrollments (class_id, trainee_email, trainee_type, status, enrolled_at) VALUES ($1,$2,$3,'enrolled',$4) RETURNING id`,
      [info.id, email, traineeType, at],
    );
    enrollments.push({ id: r.rows[0].id, classCode, email, courseCode: info.courseCode });
  }
  async function seedResult(classCode: string, email: string, examIndex: number, attemptNo: number, score: number | null, by: string, at: Date, note = '') {
    const info = classInfo[classCode];
    const exam = courseExams[info.courseCode][examIndex];
    const result = score === null ? 'absent' : score >= exam.pass ? 'passed' : 'failed';
    await db.query(
      `INSERT INTO trn_exam_results (exam_id, class_id, trainee_email, attempt_no, score, result, graded_by, note, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [exam.id, info.id, email, attemptNo, score, result, by, note, at],
    );
  }

  await seedCourse({
    code: 'FR-101', title: 'Fresher Bootcamp — Software Engineering Foundations', audience: 'fresher', category: 'Engineering', hours: 80, by: 'priya.sharma@acme.com', createdAt: ago({ d: 90 }),
    description: 'Intensive 8-week bootcamp for new graduates: programming fundamentals, data structures, building and testing REST APIs, and professional engineering practices.',
    exams: [
      { title: 'Module 1 Quiz — Programming Fundamentals', kind: 'quiz', weight: 15, pass: 60, duration: 30, instructions: 'Covers variables, control flow, functions, collections and complexity basics.' },
      { title: 'Midterm — Data Structures & Algorithms', kind: 'midterm', weight: 25, pass: 60, duration: 90, instructions: 'Problem solving with arrays, maps, trees, and big-O analysis.' },
      { title: 'Practical — Build a REST API', kind: 'practical', weight: 25, pass: 70, duration: 120, instructions: 'Implement a small REST service with validation, tests and error handling in the sandbox.' },
      { title: 'Final Exam — Software Engineering Foundations', kind: 'final', weight: 35, pass: 70, duration: 90, instructions: 'Comprehensive exam covering all modules. Passing the final exam is required to graduate from the bootcamp.' },
    ],
  });
  await seedCourse({
    code: 'FR-102', title: 'Fresher Bootcamp — Communication & Agile Ways of Working', audience: 'fresher', category: 'Professional Skills', hours: 24, by: 'hannah.lee@acme.com', createdAt: ago({ d: 85 }),
    description: 'Communication, feedback, teamwork and agile delivery practices for new graduates joining cross-functional teams.',
    exams: [
      { title: 'Agile Mindset Quiz', kind: 'quiz', weight: 30, pass: 60, duration: 30, instructions: 'Scrum roles, ceremonies, estimation and feedback loops.' },
      { title: 'Final Assessment — Agile & Communication', kind: 'final', weight: 70, pass: 70, duration: 60, instructions: 'Scenario-based final assessment: communication, stakeholder updates and agile decision making.' },
    ],
  });
  await seedCourse({
    code: 'FR-103', title: 'Fresher Bootcamp — Data Analytics Foundations', audience: 'fresher', category: 'Data', hours: 40, status: 'draft', by: 'priya.sharma@acme.com', createdAt: ago({ d: 6 }),
    description: 'Draft curriculum: SQL, spreadsheets, data visualisation and storytelling with data for fresher analysts. Pilot cohort planned for Q1 2027.',
    exams: [
      { title: 'Final Exam — Data Analytics Foundations', kind: 'final', weight: 100, pass: 70, duration: 75, instructions: 'SQL queries, data modelling basics and interpreting dashboards.' },
    ],
  });
  await seedCourse({
    code: 'OJT-201', title: 'OJT Program — Platform Operations (On-the-Job Training)', audience: 'ojt', category: 'Engineering', hours: 160, by: 'marcus.johnson@acme.com', createdAt: ago({ d: 75 }),
    description: '12-week on-the-job training for platform operations trainees: embed with the Platform team, own small production tasks and be assessed at checkpoints and at the end of the rotation.',
    exams: [
      { title: 'Onboarding Checkpoint Quiz', kind: 'quiz', weight: 10, pass: 60, duration: 30, instructions: 'Architecture overview, tooling, access and safety basics.' },
      { title: 'Mid-rotation Review', kind: 'midterm', weight: 30, pass: 65, duration: 60, instructions: 'Supervisor review of delivered tasks and demonstrated ownership.' },
      { title: 'Final Assessment — Production Readiness', kind: 'final', weight: 60, pass: 75, duration: 120, instructions: 'Final readiness assessment: incident response, runbooks, monitoring and change management.' },
    ],
  });
  await seedCourse({
    code: 'OJT-202', title: 'OJT Program — IT Support & Service Desk', audience: 'ojt', category: 'IT', hours: 120, by: 'david.okafor@acme.com', createdAt: ago({ d: 70 }),
    description: '10-week on-the-job training on the IT service desk: ticketing, SLAs, endpoint troubleshooting and customer communication.',
    exams: [
      { title: 'Ticketing & SLA Quiz', kind: 'quiz', weight: 20, pass: 60, duration: 30, instructions: 'Priority matrix, SLA targets and escalation paths.' },
      { title: 'Final Practical — Incident Handling', kind: 'final', weight: 80, pass: 70, duration: 90, instructions: 'Live simulation: triage, resolve and document a multi-user incident.' },
    ],
  });
  await seedCourse({
    code: 'EMP-301', title: 'Information Security & Compliance Essentials (Annual)', audience: 'employee', category: 'Security', hours: 8, by: 'lena.petrov@acme.com', createdAt: ago({ d: 120 }),
    description: 'Mandatory annual security awareness training for all full-time employees: phishing, data handling, access control, incident reporting and SOC 2 obligations.',
    exams: [
      { title: 'Security Essentials Quiz', kind: 'quiz', weight: 40, pass: 80, duration: 30, instructions: 'Phishing, passwords/MFA, data classification and clean desk.' },
      { title: 'Final Exam — Information Security & Compliance', kind: 'final', weight: 60, pass: 80, duration: 45, instructions: 'Comprehensive annual compliance exam. Pass mark 80.' },
    ],
  });
  await seedCourse({
    code: 'EMP-302', title: 'Cloud Architecture & Reliability for Engineers', audience: 'employee', category: 'Engineering', hours: 40, by: 'priya.sharma@acme.com', createdAt: ago({ d: 100 }),
    description: 'For full-time engineers: designing multi-region services, reliability targets, observability and cost-aware architecture.',
    exams: [
      { title: 'Cloud Fundamentals Quiz', kind: 'quiz', weight: 20, pass: 60, duration: 30, instructions: 'Compute, networking, storage and IAM basics.' },
      { title: 'Design Review Midterm', kind: 'midterm', weight: 30, pass: 65, duration: 60, instructions: 'Submit and defend a design for a highly available service.' },
      { title: 'Final Exam — Cloud Architecture & Reliability', kind: 'final', weight: 50, pass: 70, duration: 90, instructions: 'Reliability, failover, observability and cost trade-offs.' },
    ],
  });
  await seedCourse({
    code: 'EMP-303', title: 'Consultative Selling & Account Planning', audience: 'employee', category: 'Sales', hours: 32, by: 'james.wilson@acme.com', createdAt: ago({ d: 110 }),
    description: 'For full-time sales and customer success staff: discovery, value framing, multi-threading accounts and negotiation.',
    exams: [
      { title: 'Discovery Call Role-play', kind: 'practical', weight: 30, pass: 70, duration: 45, instructions: 'Assessed role-play with a mock buyer.' },
      { title: 'Final Exam — Consultative Selling', kind: 'final', weight: 70, pass: 70, duration: 60, instructions: 'Account planning, qualification and negotiation scenarios.' },
    ],
  });

  await seedClass({ code: 'FR-101-2026-11', name: 'Fresher Bootcamp SE — Cohort 2026-11', course: 'FR-101', status: 'completed', start: daysFromToday(-54), end: daysFromToday(-8), mode: 'hybrid', location: 'Singapore HQ — L12 / Teams', maxSeats: 20, master: 'priya.sharma@acme.com', officer: 'emily.zhang@acme.com', by: 'priya.sharma@acme.com' });
  await seedClass({ code: 'FR-101-2027-01', name: 'Fresher Bootcamp SE — Cohort 2027-01', course: 'FR-101', status: 'planned', start: daysFromToday(16), end: daysFromToday(62), mode: 'hybrid', location: 'Singapore HQ — L12 / Teams', maxSeats: 20, master: 'priya.sharma@acme.com', officer: 'emily.zhang@acme.com', by: 'priya.sharma@acme.com' });
  await seedClass({ code: 'FR-102-2026-12', name: 'Fresher Communication & Agile — Cohort 2026-12', course: 'FR-102', status: 'ongoing', start: daysFromToday(-12), end: daysFromToday(20), mode: 'online', location: 'Online (Teams)', maxSeats: 30, master: 'hannah.lee@acme.com', officer: 'nina.patel@acme.com', by: 'hannah.lee@acme.com' });
  await seedClass({ code: 'OJT-201-2026-11', name: 'OJT Platform Operations — Intake 2026-11', course: 'OJT-201', status: 'ongoing', start: daysFromToday(-40), end: daysFromToday(49), mode: 'onsite', location: 'Austin HQ — Platform team', maxSeats: 10, master: 'marcus.johnson@acme.com', officer: 'emily.zhang@acme.com', by: 'marcus.johnson@acme.com' });
  await seedClass({ code: 'OJT-202-2026-12', name: 'OJT IT Support — Intake 2026-12', course: 'OJT-202', status: 'ongoing', start: daysFromToday(-10), end: daysFromToday(80), mode: 'onsite', location: 'Singapore HQ — IT Service Desk', maxSeats: 8, master: 'david.okafor@acme.com', officer: 'nina.patel@acme.com', by: 'david.okafor@acme.com' });
  await seedClass({ code: 'EMP-301-2026-Q4', name: 'Information Security & Compliance — Annual 2026', course: 'EMP-301', status: 'ongoing', start: daysFromToday(-25), end: daysFromToday(5), mode: 'online', location: 'Online (self-paced)', maxSeats: 500, master: 'lena.petrov@acme.com', officer: 'sarah.kim@acme.com', by: 'lena.petrov@acme.com' });
  await seedClass({ code: 'EMP-302-2026-11', name: 'Cloud Architecture & Reliability — Nov 2026', course: 'EMP-302', status: 'completed', start: daysFromToday(-47), end: daysFromToday(-15), mode: 'online', location: 'Online (Teams)', maxSeats: 15, master: 'priya.sharma@acme.com', officer: 'sarah.kim@acme.com', by: 'priya.sharma@acme.com' });
  await seedClass({ code: 'EMP-303-2026-10', name: 'Consultative Selling & Account Planning — Oct 2026', course: 'EMP-303', status: 'completed', start: daysFromToday(-82), end: daysFromToday(-50), mode: 'onsite', location: 'New York HQ — Room Hudson', maxSeats: 20, master: 'james.wilson@acme.com', officer: 'nina.patel@acme.com', by: 'james.wilson@acme.com' });

  // enrollments
  await seedEnroll('FR-101-2026-11', 'lucas.meyer@acme.com', 'fresher', ago({ d: 54 }));
  await seedEnroll('FR-101-2026-11', 'minh.tran@acme.com', 'fresher', ago({ d: 54 }));
  await seedEnroll('FR-101-2026-11', 'aisha.khan@acme.com', 'fresher', ago({ d: 54 }));
  await seedEnroll('FR-101-2027-01', 'ethan.wright@acme.com', 'fresher', ago({ d: 3 }));
  await seedEnroll('FR-102-2026-12', 'lucas.meyer@acme.com', 'fresher', ago({ d: 12 }));
  await seedEnroll('FR-102-2026-12', 'aisha.khan@acme.com', 'fresher', ago({ d: 12 }));
  await seedEnroll('FR-102-2026-12', 'minh.tran@acme.com', 'fresher', ago({ d: 12 }));
  await seedEnroll('FR-102-2026-12', 'olivia.brown@acme.com', 'fresher', ago({ d: 12 }));
  await seedEnroll('OJT-201-2026-11', 'noah.williams@acme.com', 'ojt', ago({ d: 40 }));
  await seedEnroll('OJT-202-2026-12', 'grace.liu@acme.com', 'ojt', ago({ d: 10 }));
  for (const e of ['alex.chen@acme.com', 'emily.zhang@acme.com', 'diego.morales@acme.com', 'tom.becker@acme.com', 'sofia.rossi@acme.com', 'nina.patel@acme.com']) {
    await seedEnroll('EMP-301-2026-Q4', e, 'employee', ago({ d: 25 }));
  }
  await seedEnroll('EMP-302-2026-11', 'emily.zhang@acme.com', 'employee', ago({ d: 47 }));
  await seedEnroll('EMP-302-2026-11', 'diego.morales@acme.com', 'employee', ago({ d: 47 }));
  await seedEnroll('EMP-303-2026-10', 'sofia.rossi@acme.com', 'employee', ago({ d: 82 }));

  // FR-101 cohort 2026-11
  await seedResult('FR-101-2026-11', 'lucas.meyer@acme.com', 0, 1, 82, 'emily.zhang@acme.com', ago({ d: 46 }), 'Strong fundamentals.');
  await seedResult('FR-101-2026-11', 'lucas.meyer@acme.com', 1, 1, 76, 'emily.zhang@acme.com', ago({ d: 34 }));
  await seedResult('FR-101-2026-11', 'lucas.meyer@acme.com', 2, 1, 80, 'emily.zhang@acme.com', ago({ d: 22 }), 'Clean API design, good validation.');
  await seedResult('FR-101-2026-11', 'lucas.meyer@acme.com', 3, 1, 85, 'priya.sharma@acme.com', ago({ d: 10 }), 'Passed final exam.');
  await seedResult('FR-101-2026-11', 'minh.tran@acme.com', 0, 1, 88, 'emily.zhang@acme.com', ago({ d: 46 }));
  await seedResult('FR-101-2026-11', 'minh.tran@acme.com', 1, 1, 71, 'emily.zhang@acme.com', ago({ d: 34 }));
  await seedResult('FR-101-2026-11', 'minh.tran@acme.com', 2, 1, 58, 'emily.zhang@acme.com', ago({ d: 24 }), 'Missing error handling on edge cases.');
  await seedResult('FR-101-2026-11', 'minh.tran@acme.com', 2, 2, 76, 'emily.zhang@acme.com', ago({ d: 19 }), 'Retake passed after rework.');
  await seedResult('FR-101-2026-11', 'minh.tran@acme.com', 3, 1, 79, 'priya.sharma@acme.com', ago({ d: 10 }));
  await seedResult('FR-101-2026-11', 'aisha.khan@acme.com', 0, 1, 91, 'emily.zhang@acme.com', ago({ d: 46 }));
  await seedResult('FR-101-2026-11', 'aisha.khan@acme.com', 1, 1, 84, 'emily.zhang@acme.com', ago({ d: 34 }));
  await seedResult('FR-101-2026-11', 'aisha.khan@acme.com', 2, 1, 88, 'emily.zhang@acme.com', ago({ d: 22 }));
  await seedResult('FR-101-2026-11', 'aisha.khan@acme.com', 3, 1, 92, 'priya.sharma@acme.com', ago({ d: 10 }), 'Top score of the cohort.');
  // FR-102 cohort 2026-12
  await seedResult('FR-102-2026-12', 'lucas.meyer@acme.com', 0, 1, 72, 'nina.patel@acme.com', ago({ d: 6 }));
  await seedResult('FR-102-2026-12', 'aisha.khan@acme.com', 0, 1, 85, 'nina.patel@acme.com', ago({ d: 6 }));
  await seedResult('FR-102-2026-12', 'aisha.khan@acme.com', 1, 1, 81, 'hannah.lee@acme.com', ago({ d: 2 }), 'Great stakeholder update exercise.');
  await seedResult('FR-102-2026-12', 'minh.tran@acme.com', 0, 1, 55, 'nina.patel@acme.com', ago({ d: 6 }), 'Below pass mark (60) — retake required.');
  await seedResult('FR-102-2026-12', 'olivia.brown@acme.com', 0, 1, 68, 'nina.patel@acme.com', ago({ d: 6 }));
  await seedResult('FR-102-2026-12', 'olivia.brown@acme.com', 1, 1, null, 'hannah.lee@acme.com', ago({ d: 1 }), 'Absent — to be rescheduled.');
  // OJT-201
  await seedResult('OJT-201-2026-11', 'noah.williams@acme.com', 0, 1, 80, 'emily.zhang@acme.com', ago({ d: 36 }));
  await seedResult('OJT-201-2026-11', 'noah.williams@acme.com', 1, 1, 74, 'marcus.johnson@acme.com', ago({ d: 14 }), 'Solid ownership of two production tasks.');
  // OJT-202
  await seedResult('OJT-202-2026-12', 'grace.liu@acme.com', 0, 1, 65, 'nina.patel@acme.com', ago({ d: 5 }));
  // EMP-301 annual security
  await seedResult('EMP-301-2026-Q4', 'alex.chen@acme.com', 0, 1, 95, 'sarah.kim@acme.com', ago({ d: 20 }));
  await seedResult('EMP-301-2026-Q4', 'alex.chen@acme.com', 1, 1, 92, 'lena.petrov@acme.com', ago({ d: 15 }));
  await seedResult('EMP-301-2026-Q4', 'emily.zhang@acme.com', 0, 1, 90, 'sarah.kim@acme.com', ago({ d: 20 }));
  await seedResult('EMP-301-2026-Q4', 'emily.zhang@acme.com', 1, 1, 85, 'lena.petrov@acme.com', ago({ d: 14 }));
  await seedResult('EMP-301-2026-Q4', 'diego.morales@acme.com', 0, 1, 88, 'sarah.kim@acme.com', ago({ d: 18 }));
  await seedResult('EMP-301-2026-Q4', 'tom.becker@acme.com', 0, 1, 70, 'sarah.kim@acme.com', ago({ d: 19 }), 'Below pass mark (80).');
  await seedResult('EMP-301-2026-Q4', 'tom.becker@acme.com', 0, 2, 82, 'sarah.kim@acme.com', ago({ d: 12 }), 'Retake passed.');
  await seedResult('EMP-301-2026-Q4', 'sofia.rossi@acme.com', 0, 1, 60, 'sarah.kim@acme.com', ago({ d: 17 }), 'Below pass mark (80) — retake required.');
  await seedResult('EMP-301-2026-Q4', 'nina.patel@acme.com', 0, 1, 92, 'sarah.kim@acme.com', ago({ d: 21 }));
  await seedResult('EMP-301-2026-Q4', 'nina.patel@acme.com', 1, 1, 90, 'lena.petrov@acme.com', ago({ d: 16 }));
  // EMP-302
  await seedResult('EMP-302-2026-11', 'emily.zhang@acme.com', 0, 1, 86, 'sarah.kim@acme.com', ago({ d: 42 }));
  await seedResult('EMP-302-2026-11', 'emily.zhang@acme.com', 1, 1, 84, 'priya.sharma@acme.com', ago({ d: 32 }));
  await seedResult('EMP-302-2026-11', 'emily.zhang@acme.com', 2, 1, 90, 'priya.sharma@acme.com', ago({ d: 20 }));
  await seedResult('EMP-302-2026-11', 'diego.morales@acme.com', 0, 1, 78, 'sarah.kim@acme.com', ago({ d: 42 }));
  await seedResult('EMP-302-2026-11', 'diego.morales@acme.com', 1, 1, 66, 'priya.sharma@acme.com', ago({ d: 32 }));
  await seedResult('EMP-302-2026-11', 'diego.morales@acme.com', 2, 1, 68, 'priya.sharma@acme.com', ago({ d: 22 }), 'Below pass mark (70).');
  await seedResult('EMP-302-2026-11', 'diego.morales@acme.com', 2, 2, 82, 'priya.sharma@acme.com', ago({ d: 17 }), 'Retake passed.');
  // EMP-303
  await seedResult('EMP-303-2026-10', 'sofia.rossi@acme.com', 0, 1, 82, 'nina.patel@acme.com', ago({ d: 70 }));
  await seedResult('EMP-303-2026-10', 'sofia.rossi@acme.com', 1, 1, 85, 'james.wilson@acme.com', ago({ d: 56 }));

  // Finalize enrollments: completed + certificate when every exam of the course has been passed.
  for (const en of enrollments) {
    const info = classInfo[en.classCode];
    const exams = courseExams[en.courseCode];
    const rr = await db.query(`SELECT exam_id AS "examId", result, recorded_at AS "recordedAt" FROM trn_exam_results WHERE class_id = $1 AND lower(trainee_email) = lower($2) ORDER BY recorded_at`, [info.id, en.email]);
    const passed = new Set(rr.rows.filter((row: any) => row.result === 'passed').map((row: any) => row.examId));
    if (rr.rows.length > 0 && exams.every((e) => passed.has(e.id))) {
      const last = rr.rows[rr.rows.length - 1];
      const cert = `ACME-${new Date().getFullYear()}-${en.courseCode.replace(/[^A-Z0-9]/g, '')}-${String(en.id).padStart(4, '0')}`;
      await db.query(`UPDATE trn_enrollments SET status = 'completed', completed_at = $2, certificate_no = $3 WHERE id = $1`, [en.id, last.recordedAt || ago({ d: 1 }), cert]);
    } else if (rr.rows.length > 0) {
      await db.query(`UPDATE trn_enrollments SET status = 'in_progress' WHERE id = $1`, [en.id]);
    }
  }

  // ───────────────────────────── Employee competency assessment ─────────────────────────────
  console.log('→ Seeding competency…');
  const compMeta: Record<string, { id: number; target: number; weight: number; family: string }> = {};
  async function seedComp(code: string, name: string, category: string, family: string, target: number, weight: number, courses: string[], description: string) {
    const r = await db.query(
      `INSERT INTO cp_competencies (code, name, category, job_family, description, target_level, weight, course_codes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING id`,
      [code, name, category, family, description, target, weight, JSON.stringify(courses)],
    );
    compMeta[code] = { id: r.rows[0].id, target, weight, family };
  }
  await seedComp('CORE-COMM', 'Communication', 'behavioral', 'all', 3, 1, ['FR-102'], 'Communicates clearly and concisely in writing and in meetings; adapts the message to the audience.');
  await seedComp('CORE-AGILE', 'Agile & Collaboration', 'behavioral', 'all', 3, 1, ['FR-102'], 'Works iteratively, gives and receives feedback, and collaborates across functions.');
  await seedComp('CORE-INTEG', 'Integrity & Accountability', 'behavioral', 'all', 4, 1, [], 'Owns commitments, acts with transparency and takes responsibility for outcomes.');
  await seedComp('CORE-CUST', 'Customer Focus', 'behavioral', 'all', 3, 1, ['EMP-303'], 'Understands customer needs and makes decisions that improve customer outcomes.');
  await seedComp('TECH-DATA', 'Data Literacy & SQL', 'technical', 'all', 3, 1, ['FR-103'], 'Reads, queries and interprets data to support decisions; comfortable with SQL and basic analytics.');
  await seedComp('TECH-SEC', 'Security & Compliance Awareness', 'domain', 'all', 4, 1.5, ['EMP-301'], 'Applies security and compliance practices: phishing awareness, data handling, access hygiene and incident reporting.');
  await seedComp('TECH-PROG', 'Programming Fundamentals', 'technical', 'engineering', 3, 1.5, ['FR-101'], 'Writes clean, tested code and understands data structures, complexity and debugging.');
  await seedComp('TECH-CLOUD', 'Cloud Architecture & Reliability', 'technical', 'engineering', 4, 1.5, ['EMP-302'], 'Designs reliable, observable and cost-aware services on cloud infrastructure.');
  await seedComp('TECH-OPS', 'Incident Management & SRE Practices', 'technical', 'engineering', 3, 1.2, ['OJT-201'], 'Detects, triages, mitigates and reviews production incidents; automates toil.');
  await seedComp('TECH-QA', 'Quality Engineering & Testing', 'technical', 'engineering', 3, 1, ['FR-101'], 'Designs test strategies, writes automated tests and prevents regressions.');
  await seedComp('TECH-ITSM', 'IT Service Management', 'technical', 'it', 3, 1.2, ['OJT-202'], 'Handles tickets, SLAs, escalations and end-user communication on the service desk.');
  await seedComp('SALES-DISC', 'Consultative Discovery', 'domain', 'sales', 3, 1.2, ['EMP-303'], 'Runs discovery conversations, qualifies opportunities and builds account plans.');
  await seedComp('LEAD-COACH', 'Coaching & People Leadership', 'leadership', 'leadership', 4, 1, [], 'Coaches team members, gives actionable feedback and builds high-performing teams.');

  const familyFor = (dept: string) => {
    const d = dept.toLowerCase();
    if (d === 'engineering' || d === 'technology' || d === 'security') return 'engineering';
    if (d === 'sales' || d === 'customer success') return 'sales';
    if (d === 'product') return 'product';
    if (d === 'it') return 'it';
    if (d === 'finance') return 'finance';
    if (d === 'people') return 'people';
    if (d === 'executive') return 'leadership';
    return 'all';
  };
  const levelFor = (score: number) => (score < 2 ? 'Needs Improvement' : score < 3 ? 'Developing' : score < 3.75 ? 'Proficient' : score < 4.5 ? 'Strong' : 'Outstanding');
  type RatingSeed = { self?: number; manager?: number; final?: number; selfNote?: string; managerNote?: string };
  function buildRatings(dept: string, base: RatingSeed, overrides: Record<string, RatingSeed> = {}): Record<string, RatingSeed> {
    const out: Record<string, RatingSeed> = {};
    for (const [code, m] of Object.entries(compMeta)) {
      if (m.family !== 'all' && m.family !== familyFor(dept)) continue;
      out[code] = { ...base, ...(overrides[code] || {}) };
    }
    return out;
  }
  async function seedAssessment(o: {
    employee: string; dept: string; period: string; type: string; reviewer: string; status: string; due?: string | null;
    ratings: Record<string, RatingSeed>; selfComment?: string; reviewerComment?: string; strengths?: string; gaps?: string; devPlan?: string;
    createdDaysAgo: number; finalizeDaysAgo?: number;
  }) {
    const createdAt = ago({ d: o.createdDaysAgo });
    const ar = await db.query(
      `INSERT INTO cp_assessments (employee_email, reviewer_email, period, review_type, status, due_date, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,'draft',$5,$2,$6,$6) RETURNING id`,
      [o.employee, o.reviewer, o.period, o.type, o.due ?? null, createdAt],
    );
    const aid = ar.rows[0].id as number;
    const items = Object.entries(compMeta).filter(([, m]) => m.family === 'all' || m.family === familyFor(o.dept));
    const scoreRows: { code: string; target: number; weight: number; final: number }[] = [];
    for (const [code, m] of items) {
      const rt = o.ratings[code] || {};
      const selfR = o.status === 'draft' ? null : (rt.self ?? 3);
      const mgrR = o.status === 'manager_reviewed' || o.status === 'finalized' ? (rt.manager ?? selfR ?? 3) : null;
      const finR = o.status === 'finalized' ? (rt.final ?? mgrR ?? selfR ?? 3) : null;
      await db.query(
        `INSERT INTO cp_assessment_items (assessment_id, competency_id, target_level, weight, self_rating, manager_rating, final_rating, self_comment, manager_comment)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [aid, m.id, m.target, m.weight, selfR, mgrR, finR, rt.selfNote || '', rt.managerNote || ''],
      );
      if (finR !== null) scoreRows.push({ code, target: m.target, weight: m.weight, final: finR });
    }
    if (o.status === 'draft') return;
    const selfAt = ago({ d: Math.max(1, o.createdDaysAgo - 2) });
    if (o.status === 'self_submitted') {
      await db.query(`UPDATE cp_assessments SET status='self_submitted', self_submitted_at=$2, self_comment=$3, updated_at=$2 WHERE id=$1`, [aid, selfAt, o.selfComment || '']);
      return;
    }
    const mgrAt = ago({ d: Math.max(1, o.createdDaysAgo - 5) });
    if (o.status === 'manager_reviewed') {
      await db.query(
        `UPDATE cp_assessments SET status='manager_reviewed', self_submitted_at=$2, manager_reviewed_at=$3, self_comment=$4, reviewer_comment=$5, strengths=$6, gaps=$7, development_plan=$8, updated_at=$3 WHERE id=$1`,
        [aid, selfAt, mgrAt, o.selfComment || '', o.reviewerComment || '', o.strengths || '', o.gaps || '', o.devPlan || ''],
      );
      return;
    }
    const finAt = ago({ d: Math.max(1, o.finalizeDaysAgo ?? 3) });
    const totalW = scoreRows.reduce((s, x) => s + x.weight, 0) || 1;
    const score = Math.round((scoreRows.reduce((s, x) => s + x.final * x.weight, 0) / totalW) * 100) / 100;
    const autoGaps = scoreRows.filter((x) => x.final < x.target).map((x) => `${x.code} (${x.final}/${x.target})`).join(', ');
    const autoStrengths = scoreRows.filter((x) => x.final >= x.target + 1).map((x) => `${x.code} (+${x.final - x.target})`).join(', ');
    await db.query(
      `UPDATE cp_assessments SET status='finalized', self_submitted_at=$2, manager_reviewed_at=$3, finalized_at=$4, finalized_by=$5, overall_score=$6, overall_level=$7,
         self_comment=$8, reviewer_comment=$9, strengths=$10, gaps=$11, development_plan=$12, updated_at=$4 WHERE id=$1`,
      [aid, selfAt, mgrAt, finAt, o.reviewer, score, levelFor(score), o.selfComment || '', o.reviewerComment || '', o.strengths || autoStrengths, o.gaps || autoGaps, o.devPlan || ''],
    );
  }

  // 2026-H2 (current period)
  await seedAssessment({
    employee: 'lucas.meyer@acme.com', dept: 'Engineering', period: '2026-H2', type: 'probation', reviewer: 'marcus.johnson@acme.com', status: 'finalized', due: daysFromToday(-5),
    ratings: buildRatings('Engineering', { self: 4, manager: 4, final: 4 }, {
      'CORE-CUST': { self: 3, manager: 3, final: 3 },
      'TECH-PROG': { self: 4, manager: 4, final: 4, managerNote: 'Very solid for a fresher; clean, tested code.' },
      'TECH-CLOUD': { self: 3, manager: 2, final: 2, managerNote: 'Needs structured practice: architecture, reliability and cost.' },
      'TECH-DATA': { self: 3, manager: 2, final: 2, managerNote: 'SQL joins and window functions still shaky.' },
      'TECH-OPS': { self: 3, manager: 2, final: 2, managerNote: 'No production on-call exposure yet.' },
      'TECH-QA': { self: 3, manager: 3, final: 3 },
      'TECH-SEC': { self: 4, manager: 4, final: 4 },
    }),
    selfComment: 'I grew a lot during the bootcamp and feel confident in coding, but I want to deepen cloud and data skills.',
    reviewerComment: 'Great start. Ready for squad work with a mentor; book EMP-302 and the data foundations course next.',
    devPlan: 'Complete EMP-302 (Cloud Architecture) in Q1 2027, attend the data foundations pilot (FR-103) and shadow two on-call shifts.',
    createdDaysAgo: 16, finalizeDaysAgo: 3,
  });
  await seedAssessment({
    employee: 'minh.tran@acme.com', dept: 'Engineering', period: '2026-H2', type: 'probation', reviewer: 'marcus.johnson@acme.com', status: 'manager_reviewed', due: daysFromToday(2),
    ratings: buildRatings('Engineering', { self: 3, manager: 3 }, { 'TECH-QA': { self: 4, manager: 4, managerNote: 'Excellent test coverage mindset.' }, 'TECH-PROG': { self: 3, manager: 3 } }),
    selfComment: 'Testing and API work are my strengths; still building confidence in system design.',
    reviewerComment: 'Solid progress after the retake. Ready to finalize after calibration.', strengths: 'TECH-QA (+1)', gaps: 'TECH-CLOUD, TECH-OPS', devPlan: 'Join platform OJT shadowing and complete EMP-302.',
    createdDaysAgo: 14,
  });
  await seedAssessment({
    employee: 'aisha.khan@acme.com', dept: 'Data & Analytics', period: '2026-H2', type: 'probation', reviewer: 'priya.sharma@acme.com', status: 'self_submitted', due: daysFromToday(3),
    ratings: buildRatings('Data & Analytics', { self: 4 }, { 'TECH-DATA': { self: 5, selfNote: 'Led the cohort analytics dashboard project.' }, 'CORE-COMM': { self: 4 } }),
    selfComment: 'Strong on data and communication; looking for more exposure to cloud data pipelines.',
    createdDaysAgo: 10,
  });
  await seedAssessment({ employee: 'olivia.brown@acme.com', dept: 'Product', period: '2026-H2', type: 'probation', reviewer: 'sarah.kim@acme.com', status: 'draft', due: daysFromToday(7), ratings: {}, createdDaysAgo: 2 });
  await seedAssessment({
    employee: 'noah.williams@acme.com', dept: 'Engineering', period: '2026-H2', type: 'ojt_review', reviewer: 'marcus.johnson@acme.com', status: 'manager_reviewed', due: daysFromToday(-2),
    ratings: buildRatings('Engineering', { self: 3, manager: 3 }, { 'TECH-OPS': { self: 4, manager: 4, managerNote: 'Owns runbook updates and incident follow-ups.' }, 'TECH-PROG': { self: 3, manager: 2, managerNote: 'Scripting quality needs consistency.' } }),
    selfComment: 'I enjoyed owning two production tasks and want to keep improving automation.',
    reviewerComment: 'Strong operational instincts; coding consistency is the main gap.', devPlan: 'Finish OJT-201 final assessment, pair weekly with Emily on automation scripts.',
    createdDaysAgo: 9,
  });
  await seedAssessment({
    employee: 'grace.liu@acme.com', dept: 'IT', period: '2026-H2', type: 'ojt_review', reviewer: 'david.okafor@acme.com', status: 'self_submitted', due: daysFromToday(4),
    ratings: buildRatings('IT', { self: 3 }, { 'TECH-ITSM': { self: 4, selfNote: 'Handled 40+ tickets during the first month.' }, 'CORE-CUST': { self: 4 } }),
    selfComment: 'Comfortable with the ticketing tool and SLA priorities; need more practice on network troubleshooting.',
    createdDaysAgo: 6,
  });
  await seedAssessment({
    employee: 'diego.morales@acme.com', dept: 'Engineering', period: '2026-H2', type: 'mid_year', reviewer: 'marcus.johnson@acme.com', status: 'finalized', due: daysFromToday(-10),
    ratings: buildRatings('Engineering', { self: 4, manager: 4, final: 4 }, {
      'TECH-CLOUD': { self: 4, manager: 4, final: 4, managerNote: 'Led the active/active architecture review.' },
      'TECH-OPS': { self: 5, manager: 5, final: 5, managerNote: 'Exceptional incident command during the payments SEV2.' },
      'TECH-DATA': { self: 3, manager: 2, final: 2, managerNote: 'Query performance analysis is a growth area.' },
      'TECH-SEC': { self: 4, manager: 3, final: 3, managerNote: 'Complete the annual security training and apply it to runbooks.' },
      'TECH-QA': { self: 3, manager: 3, final: 3 },
      'CORE-CUST': { self: 3, manager: 3, final: 3 },
    }),
    selfComment: 'Proud of the reliability work this half; want to improve data analysis and formal security practices.',
    reviewerComment: 'A strong half with visible impact on reliability. Two clear development areas.',
    devPlan: 'Refresh SQL and data analysis (FR-103) and complete the annual security program (EMP-301) before the next review.',
    createdDaysAgo: 24, finalizeDaysAgo: 4,
  });
  await seedAssessment({
    employee: 'emily.zhang@acme.com', dept: 'Engineering', period: '2026-H2', type: 'mid_year', reviewer: 'marcus.johnson@acme.com', status: 'manager_reviewed', due: daysFromToday(1),
    ratings: buildRatings('Engineering', { self: 4, manager: 4 }, { 'TECH-CLOUD': { self: 4, manager: 4, managerNote: 'Excellent design review participation.' }, 'TECH-PROG': { self: 5, manager: 5, managerNote: 'Reference for code quality in the team.' } }),
    selfComment: 'Delivered the checkout latency work and mentored two freshers.',
    reviewerComment: 'Exceeds expectations on engineering craft; ready for calibration.',
    createdDaysAgo: 13,
  });
  await seedAssessment({
    employee: 'tom.becker@acme.com', dept: 'Finance', period: '2026-H2', type: 'annual', reviewer: 'robert.liu@acme.com', status: 'finalized', due: daysFromToday(-6),
    ratings: buildRatings('Finance', { self: 4, manager: 4, final: 4 }, {
      'TECH-DATA': { self: 3, manager: 2, final: 2, managerNote: 'Reports rely on manual spreadsheets; SQL would save time.' },
      'TECH-SEC': { self: 3, manager: 3, final: 3, managerNote: 'Complete the annual security exam.' },
      'CORE-COMM': { self: 4, manager: 4, final: 4, managerNote: 'Clear and concise cost reports.' },
      'CORE-AGILE': { self: 3, manager: 3, final: 3 },
      'CORE-INTEG': { self: 4, manager: 4, final: 4 },
      'CORE-CUST': { self: 4, manager: 4, final: 4 },
    }),
    selfComment: 'Finance reporting is in good shape; I want to automate more of the monthly close.',
    reviewerComment: 'Reliable and thorough. Data skills are the main opportunity.',
    devPlan: 'Complete EMP-301 this quarter and take FR-103 data foundations in Q1 2027.',
    createdDaysAgo: 20, finalizeDaysAgo: 5,
  });
  // 2026-H1 (historical, finalized)
  await seedAssessment({
    employee: 'diego.morales@acme.com', dept: 'Engineering', period: '2026-H1', type: 'mid_year', reviewer: 'marcus.johnson@acme.com', status: 'finalized', due: '2026-06-30',
    ratings: buildRatings('Engineering', { self: 4, manager: 3, final: 3 }, { 'TECH-OPS': { self: 4, manager: 4, final: 4 }, 'TECH-CLOUD': { self: 3, manager: 3, final: 3 }, 'TECH-DATA': { self: 3, manager: 3, final: 3 }, 'TECH-QA': { self: 3, manager: 3, final: 3 }, 'CORE-CUST': { self: 3, manager: 3, final: 3 } }),
    selfComment: 'First half focused on stabilizing the platform.',
    reviewerComment: 'Solid contributor; growing into incident leadership.',
    createdDaysAgo: 200, finalizeDaysAgo: 185,
  });
  await seedAssessment({
    employee: 'emily.zhang@acme.com', dept: 'Engineering', period: '2026-H1', type: 'mid_year', reviewer: 'marcus.johnson@acme.com', status: 'finalized', due: '2026-06-30',
    ratings: buildRatings('Engineering', { self: 4, manager: 4, final: 4 }, { 'TECH-CLOUD': { self: 3, manager: 3, final: 3 }, 'TECH-PROG': { self: 4, manager: 4, final: 4 }, 'TECH-DATA': { self: 3, manager: 3, final: 3 }, 'CORE-CUST': { self: 3, manager: 3, final: 3 } }),
    selfComment: 'Shipped the caching layer and improved API test coverage.',
    reviewerComment: 'Consistently strong; ready for more architectural ownership.',
    createdDaysAgo: 205, finalizeDaysAgo: 188,
  });

  // ───────────────────────────── Meeting room booking ─────────────────────────────
  console.log('→ Seeding rooms…');
  const roomIds: Record<string, number> = {};
  const roomDefs: [string, string, number, string, string, string[], string, string][] = [
    ['Orchard', 'Singapore HQ — L12', 12, '08:30', '18:00', ['tv', 'video-conference', 'whiteboard'], 'Main meeting room next to the reception.', 'active'],
    ['Marina', 'Singapore HQ — L12', 6, '08:30', '11:00', ['tv', 'whiteboard'], 'Morning-only huddle room (bookable 08:30–11:00).', 'active'],
    ['Harbour', 'Singapore HQ — L12', 20, '09:00', '18:30', ['projector', 'video-conference', 'whiteboard', 'conference-phone'], 'Town-hall and training room.', 'active'],
    ['Hudson', 'New York HQ — Floor 8', 10, '08:00', '17:30', ['tv', 'video-conference', 'whiteboard'], 'Mid-size room for customer calls and reviews.', 'active'],
    ['Central Park', 'New York HQ — Floor 8', 4, '08:00', '17:30', ['whiteboard'], 'Small huddle room for 1:1s and mentoring.', 'active'],
    ['Thames', 'London Office — Floor 3', 8, '08:30', '17:00', ['tv', 'video-conference'], 'Quiet room with a river view.', 'active'],
    ['Spree', 'Berlin Office — Floor 2', 6, '09:00', '17:00', ['tv', 'whiteboard'], 'Team room for the Berlin hub.', 'active'],
    ['Colorado', 'Austin HQ — Floor 5', 14, '08:30', '18:00', ['projector', 'video-conference', 'whiteboard'], 'Large room used for engineering workshops.', 'active'],
    ['Titan', 'Austin HQ — Floor 5', 30, '08:00', '18:00', ['projector', 'video-conference', 'conference-phone'], 'Auditorium — under AV upgrade, back in service in January 2027.', 'maintenance'],
  ];
  for (const r of roomDefs) {
    const res = await db.query(
      `INSERT INTO rm_rooms (name, location, capacity, open_time, close_time, amenities, description, status) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING id`,
      [r[0], r[1], r[2], r[3], r[4], JSON.stringify(r[5]), r[6], r[7]],
    );
    roomIds[r[0]] = res.rows[0].id;
  }
  async function seedBooking(room: string, date: string, start: string, end: string, title: string, organizer: string, attendees: string[], purpose: string, status = 'confirmed', reason = '') {
    await db.query(
      `INSERT INTO rm_bookings (room_id, title, purpose, organizer_email, attendees, booking_date, start_time, end_time, status, cancel_reason, created_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$4)`,
      [roomIds[room], title, purpose, organizer, JSON.stringify(attendees), date, start, end, status, reason],
    );
  }
  await seedBooking('Orchard', daysFromToday(-2), '10:00', '11:00', 'Weekly Engineering Sync', 'priya.sharma@acme.com', ['alex.chen@acme.com', 'marcus.johnson@acme.com', 'emily.zhang@acme.com', 'diego.morales@acme.com'], 'Weekly engineering leadership sync.');
  await seedBooking('Harbour', daysFromToday(-1), '14:00', '15:30', 'All-hands rehearsal', 'meera.nair@acme.com', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'hannah.lee@acme.com'], 'Dry run of the quarterly all-hands.');
  await seedBooking('Orchard', daysFromToday(0), '09:00', '10:30', 'Platform standup & sprint planning', 'marcus.johnson@acme.com', ['diego.morales@acme.com', 'emily.zhang@acme.com', 'noah.williams@acme.com'], 'Sprint planning for the Platform squad.');
  await seedBooking('Orchard', daysFromToday(0), '14:00', '15:00', 'Vendor call — CloudScale', 'david.okafor@acme.com', ['alex.chen@acme.com', 'tom.becker@acme.com'], 'Renewal discussion with CloudScale.');
  await seedBooking('Marina', daysFromToday(0), '08:30', '10:00', 'Fresher check-in — Lucas', 'priya.sharma@acme.com', ['lucas.meyer@acme.com'], 'Probation check-in.');
  await seedBooking('Marina', daysFromToday(0), '10:00', '11:00', '1:1 Alex / Priya', 'alex.chen@acme.com', ['priya.sharma@acme.com'], 'Weekly 1:1.');
  await seedBooking('Harbour', daysFromToday(0), '13:30', '16:30', 'Fresher Bootcamp — Module review', 'priya.sharma@acme.com', ['lucas.meyer@acme.com', 'minh.tran@acme.com', 'aisha.khan@acme.com', 'ethan.wright@acme.com'], 'Review session for the fresher cohorts.');
  await seedBooking('Hudson', daysFromToday(0), '10:00', '11:00', 'Globex escalation prep', 'james.wilson@acme.com', ['sofia.rossi@acme.com', 'nina.patel@acme.com'], 'Prepare talking points for the Globex call.');
  await seedBooking('Thames', daysFromToday(0), '15:00', '16:00', 'SOC 2 evidence review', 'lena.petrov@acme.com', ['david.okafor@acme.com', 'hannah.lee@acme.com'], 'Review access-review evidence before submitting to the auditor.');
  await seedBooking('Spree', daysFromToday(0), '09:30', '10:30', 'EU hiring sync', 'hannah.lee@acme.com', ['lena.petrov@acme.com'], 'Hiring pipeline for the Berlin hub.');
  await seedBooking('Orchard', daysFromToday(0), '16:00', '17:00', 'Vendor demo — cancelled', 'david.okafor@acme.com', ['alex.chen@acme.com', 'marcus.johnson@acme.com'], 'CloudScale add-on demo.', 'cancelled', 'Vendor rescheduled to next week.');
  await seedBooking('Orchard', daysFromToday(1), '09:00', '11:00', 'Q4 Migration Cutover — Go/No-Go', 'alex.chen@acme.com', ['priya.sharma@acme.com', 'marcus.johnson@acme.com', 'diego.morales@acme.com', 'sarah.kim@acme.com', 'emily.zhang@acme.com', 'lena.petrov@acme.com'], 'Final readiness review before the cutover window.');
  await seedBooking('Marina', daysFromToday(1), '08:30', '09:30', 'Interview debrief — Staff Engineer', 'hannah.lee@acme.com', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com'], 'Submit scorecards and align on the recommendation.');
  await seedBooking('Harbour', daysFromToday(2), '09:00', '12:00', 'OJT-201 Mid-rotation workshop', 'marcus.johnson@acme.com', ['noah.williams@acme.com', 'priya.sharma@acme.com', 'emily.zhang@acme.com'], 'Hands-on workshop for the platform OJT intake.');
  await seedBooking('Central Park', daysFromToday(2), '13:00', '14:00', 'Mentoring — Emily & Minh', 'emily.zhang@acme.com', ['minh.tran@acme.com'], 'Career mentoring session.');
  await seedBooking('Hudson', daysFromToday(3), '14:00', '15:30', 'Sales pipeline review', 'james.wilson@acme.com', ['sofia.rossi@acme.com', 'nina.patel@acme.com', 'meera.nair@acme.com'], 'Deal inspection for Q1.');
  await seedBooking('Orchard', daysFromToday(3), '16:00', '17:00', 'Staff Engineer interview debrief', 'hannah.lee@acme.com', ['alex.chen@acme.com', 'priya.sharma@acme.com', 'marcus.johnson@acme.com'], 'Hiring committee debrief.');
  await seedBooking('Colorado', daysFromToday(4), '10:00', '12:00', 'Platform architecture review', 'marcus.johnson@acme.com', ['priya.sharma@acme.com', 'diego.morales@acme.com', 'emily.zhang@acme.com', 'noah.williams@acme.com'], 'Review the active/active API tier design.');
  await seedBooking('Thames', daysFromToday(5), '10:00', '11:00', 'Board update prep', 'alex.chen@acme.com', ['tom.becker@acme.com'], 'Review numbers for the board reliability section.');
  await seedBooking('Spree', daysFromToday(6), '13:00', '14:30', 'Security training dry-run', 'lena.petrov@acme.com', ['priya.sharma@acme.com', 'hannah.lee@acme.com'], 'Dry run of the 2027 security awareness workshop.');
  await seedBooking('Orchard', daysFromToday(7), '15:00', '16:30', 'Cohort 2027-01 kickoff planning', 'priya.sharma@acme.com', ['emily.zhang@acme.com', 'hannah.lee@acme.com'], 'Plan the January fresher bootcamp cohort.');

  // ───────────────────────────── Device registry & provisioning ─────────────────────────────
  console.log('→ Seeding devices…');
  const deviceYear = new Date().getFullYear();
  const DEVICE_PREFIX: Record<string, string> = { case_pc: 'ACME-PC', laptop: 'ACME-LT', monitor: 'ACME-MN', thinclient: 'ACME-TC' };
  const DEVICE_LABELS: Record<string, string> = { case_pc: 'Case PC', laptop: 'Laptop', monitor: 'Monitor', thinclient: 'ThinClient' };
  const DEVICE_MODELS: Record<string, { brand: string; model: string }[]> = {
    case_pc: [{ brand: 'Dell', model: 'OptiPlex 7010' }, { brand: 'HP', model: 'ProDesk 400 G9' }],
    laptop: [{ brand: 'Lenovo', model: 'ThinkPad T14 Gen 4' }, { brand: 'Dell', model: 'Latitude 5440' }, { brand: 'Apple', model: 'MacBook Pro 14 M3' }],
    monitor: [{ brand: 'Dell', model: 'P2422H 24" IPS' }, { brand: 'LG', model: '27UP850 27" 4K' }, { brand: 'HP', model: 'E24 G5 24"' }],
    thinclient: [{ brand: 'Dell', model: 'Wyse 5070' }, { brand: 'HP', model: 't640 Thin Client' }],
  };
  const devAssetCounters: Record<string, number> = { case_pc: 0, laptop: 0, monitor: 0, thinclient: 0 };
  const devAssetByCode: Record<string, { id: number; assetCode: string; deviceType: string; serialNumber: string; brand: string; model: string }> = {};
  const dayAgo = (days: number) => new Date(Date.now() - days * 86400000);
  async function seedDevAsset(deviceType: string, status: string, holder: string | null, opts: {
    location?: string; notes?: string; purchaseDaysAgo?: number; warrantyDaysFromNow?: number;
    assignedDaysAgo?: number; provisionedDaysAgo?: number; retiredDaysAgo?: number; assetCode?: string;
  } = {}) {
    devAssetCounters[deviceType]++;
    const prefix = DEVICE_PREFIX[deviceType];
    const code = opts.assetCode || `${prefix}-${String(devAssetCounters[deviceType]).padStart(4, '0')}`;
    const serial = `SN-${deviceType.toUpperCase().slice(0, 2)}-${deviceYear}-${String(devAssetCounters[deviceType]).padStart(4, '0')}`;
    const m = DEVICE_MODELS[deviceType][devAssetCounters[deviceType] % DEVICE_MODELS[deviceType].length];
    const purchaseDate = daysFromToday(-(opts.purchaseDaysAgo ?? 260));
    const warrantyUntil = daysFromToday(opts.warrantyDaysFromNow ?? 365);
    const assignedAt = holder && (status === 'reserved' || status === 'assigned') && opts.assignedDaysAgo !== undefined ? ago({ d: opts.assignedDaysAgo }) : null;
    const provisionedAt = status === 'assigned' && opts.provisionedDaysAgo !== undefined ? ago({ d: opts.provisionedDaysAgo }) : null;
    const retiredAt = status === 'retired' ? ago({ d: opts.retiredDaysAgo ?? 20 }) : null;
    const r = await db.query(
      `INSERT INTO dev_assets (asset_code, device_type, brand, model, serial_number, status, holder_email, location, purchase_date, warranty_until, notes, assigned_at, provisioned_at, retired_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [code, deviceType, m.brand, m.model, serial, status, holder, opts.location || 'Acme Corp — IT Store', purchaseDate, warrantyUntil, opts.notes || '', assignedAt, provisionedAt, retiredAt],
    );
    const asset = { id: r.rows[0].id as number, assetCode: code, deviceType, serialNumber: serial, brand: m.brand, model: m.model };
    devAssetByCode[code] = asset;
    return asset;
  }

  async function seedDevEmail(ticketId: number, ticketNo: string, employeeEmail: string, subject: string, body: string, at: Date, importance = 'normal') {
    const threadId = `${ticketNo.toLowerCase()}@devices.acme.com`;
    const sent = await db.query(
      `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, attachments, received_at, sent_at)
       VALUES ($1,'sent',$1,$2,$3::jsonb,'[]'::jsonb,'[]'::jsonb,$4,$5,$6,true,$7,'[]'::jsonb,$8,$8) RETURNING id`,
      ['david.okafor@acme.com', 'IT Asset Desk', JSON.stringify([employeeEmail]), subject, body, importance, threadId, at],
    );
    if (employeeEmail.toLowerCase() !== 'david.okafor@acme.com') {
      await db.query(
        `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, attachments, received_at)
         VALUES ($1,'inbox','david.okafor@acme.com','IT Asset Desk',$2::jsonb,'[]'::jsonb,'[]'::jsonb,$3,$4,$5,false,$6,'[]'::jsonb,$7)`,
        [employeeEmail, JSON.stringify([employeeEmail]), subject, body, importance, threadId, at],
      );
    }
    await db.query(
      `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details, created_at) VALUES ($1,'email_sent','david.okafor@acme.com',$2,$3::jsonb,$4)`,
      [ticketId, subject, JSON.stringify({ to: [employeeEmail], subject, emailId: sent.rows[0].id, body }), at],
    );
  }

  type SeedDevTicketOpts = {
    employee: string; requester?: string; reason: string; items: { deviceType: string; quantity: number; note?: string }[];
    status: string; history: string[]; actionDaysAgo: Record<string, number>; assets?: { id: number; assetCode: string; deviceType: string }[];
    actor?: string; emails?: boolean; approveNote?: string; cancelReason?: string;
  };
  async function seedDevTicket(o: SeedDevTicketOpts) {
    const actor = o.actor || 'david.okafor@acme.com';
    const requester = o.requester || o.employee;
    const at = (action: string) => (o.actionDaysAgo[action] !== undefined ? ago({ d: o.actionDaysAgo[action] }) : null);
    const provided = Object.values(o.actionDaysAgo);
    const updatedAt = ago({ d: Math.min(...provided) });
    const createdAt = at('created') || updatedAt;
    const itemText = o.items.map((i) => `${DEVICE_LABELS[i.deviceType] || i.deviceType} ×${i.quantity}`).join(', ');
    const assetCodes = (o.assets || []).map((a) => a.assetCode);
    const checkResult = o.history.includes('checked') ? JSON.stringify({ ok: true, issues: [], note: 'Seeded stock & quota check passed' }) : null;
    const r = await db.query(
      `INSERT INTO dev_tickets (ticket_no, employee_email, requested_by, reason, status, check_result,
         checked_by, checked_at, approved_by, approved_at, approval_note, assigned_by, assigned_at, provisioned_by, provisioned_at,
         closed_by, closed_at, cancelled_by, cancelled_at, cancel_reason, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
      [
        `TMP-${o.employee}-${Math.random().toString(36).slice(2, 10)}`, o.employee, requester, o.reason, o.status, checkResult,
        o.history.includes('checked') ? actor : null, at('checked'),
        o.history.includes('approved') ? actor : null, at('approved'), o.approveNote || '',
        o.history.includes('assigned') ? actor : null, at('assigned'),
        o.history.includes('provisioned') ? actor : null, at('provisioned'),
        o.history.includes('closed') ? actor : null, at('closed'),
        o.history.includes('cancelled') ? actor : null, at('cancelled'),
        o.cancelReason || '', createdAt, updatedAt,
      ],
    );
    const ticketId = r.rows[0].id as number;
    const ticketNo = `PRV-${deviceYear}-${String(ticketId).padStart(4, '0')}`;
    await db.query(`UPDATE dev_tickets SET ticket_no = $1 WHERE id = $2`, [ticketNo, ticketId]);
    for (const it of o.items) {
      await db.query(`INSERT INTO dev_ticket_items (ticket_id, device_type, quantity, note) VALUES ($1,$2,$3,$4)`, [ticketId, it.deviceType, it.quantity, it.note || '']);
    }
    if (o.assets && o.assets.length) {
      const assignedAt = at('assigned') || updatedAt;
      for (const a of o.assets) {
        await db.query(`INSERT INTO dev_ticket_assets (ticket_id, asset_id, device_type, assigned_at) VALUES ($1,$2,$3,$4)`, [ticketId, a.id, a.deviceType, assignedAt]);
      }
    }
    const notes: Record<string, string> = {
      created: `Requested ${itemText}${o.reason ? ` — ${o.reason}` : ''}`,
      checked: 'Stock availability and employee quota check passed',
      approved: o.approveNote ? `Approved: ${o.approveNote}` : 'Approved',
      assigned: `Assigned asset code(s): ${assetCodes.join(', ')}`,
      provisioned: `Provisioned/handed over: ${assetCodes.join(', ')}`,
      closed: 'Ticket closed',
      cancelled: o.cancelReason ? `Cancelled: ${o.cancelReason}` : 'Cancelled',
    };
    const subjects: Record<string, string> = {
      created: `[${ticketNo}] Device provisioning ticket created`,
      checked: `[${ticketNo}] Stock & quota check passed — awaiting approval`,
      approved: `[${ticketNo}] Device provisioning ticket approved`,
      assigned: `[${ticketNo}] Device asset codes assigned to your account: ${assetCodes.join(', ')}`,
      provisioned: `[${ticketNo}] Devices provisioned / handed over: ${assetCodes.join(', ')}`,
      closed: `[${ticketNo}] Device provisioning ticket closed`,
      cancelled: `[${ticketNo}] Device provisioning ticket cancelled`,
    };
    for (const action of o.history) {
      const actionAt = at(action) || createdAt;
      await db.query(
        `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details, created_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
        [ticketId, action, action === 'created' ? requester : actor, notes[action] || action, JSON.stringify(action === 'assigned' || action === 'provisioned' ? { assetCodes } : action === 'approved' ? { note: o.approveNote || '' } : action === 'cancelled' ? { reason: o.cancelReason || '' } : null), actionAt],
      );
      if (o.emails) {
        const body = `Hello ${nameOf[o.employee] || o.employee},\n\nDevice provisioning ticket ${ticketNo} update.\n\nStatus: ${action}\nItems: ${itemText}${(action === 'assigned' || action === 'provisioned') && assetCodes.length ? `\nAsset codes: ${assetCodes.join(', ')}` : ''}${action === 'cancelled' && o.cancelReason ? `\nReason: ${o.cancelReason}` : ''}\n\nIT Asset Desk · Acme Corp`;
        await seedDevEmail(ticketId, ticketNo, o.employee, subjects[action] || `[${ticketNo}] Update`, body, new Date(actionAt.getTime() + 1000));
      }
    }
    return { id: ticketId, ticketNo };
  }

  // 16 employees with existing assigned devices (legacy closed provisioning tickets)
  const deviceAssignments: [string, string[]][] = [
    ['alex.chen@acme.com', ['case_pc', 'laptop', 'monitor', 'monitor']],
    ['priya.sharma@acme.com', ['case_pc', 'laptop', 'thinclient', 'monitor', 'monitor', 'monitor']],
    ['marcus.johnson@acme.com', ['case_pc', 'laptop', 'monitor', 'monitor']],
    ['emily.zhang@acme.com', ['laptop', 'monitor']],
    ['diego.morales@acme.com', ['laptop', 'thinclient', 'monitor', 'monitor']],
    ['david.okafor@acme.com', ['case_pc', 'thinclient', 'monitor', 'monitor']],
    ['tom.becker@acme.com', ['laptop', 'monitor']],
    ['sofia.rossi@acme.com', ['laptop']],
    ['hannah.lee@acme.com', ['laptop', 'monitor']],
    ['lucas.meyer@acme.com', ['laptop', 'monitor']],
    ['minh.tran@acme.com', ['laptop', 'monitor']],
    ['noah.williams@acme.com', ['case_pc', 'monitor']],
    ['grace.liu@acme.com', ['laptop', 'monitor']],
    ['aisha.khan@acme.com', ['laptop', 'monitor']],
    ['olivia.brown@acme.com', ['laptop', 'monitor']],
    ['yuki.tanaka@acme.com', ['laptop', 'monitor']],
  ];
  let assignmentIndex = 0;
  for (const [employee, types] of deviceAssignments) {
    assignmentIndex++;
    const assignedDaysAgo = 50 + assignmentIndex * 4;
    const assets = [];
    for (const type of types) {
      assets.push(await seedDevAsset(type, 'assigned', employee, {
        location: 'Acme Corp — assigned to employee',
        purchaseDaysAgo: 300 + assignmentIndex * 5,
        warrantyDaysFromNow: 365 - assignmentIndex * 5,
        assignedDaysAgo,
        provisionedDaysAgo: assignedDaysAgo - 1,
      }));
    }
    const counts: Record<string, number> = {};
    for (const type of types) counts[type] = (counts[type] || 0) + 1;
    const items = Object.entries(counts).map(([deviceType, quantity]) => ({ deviceType, quantity }));
    await seedDevTicket({
      employee, reason: 'Standard new-joiner equipment bundle',
      items, status: 'closed', history: ['created', 'checked', 'approved', 'assigned', 'provisioned', 'closed'],
      actionDaysAgo: { created: assignedDaysAgo + 4, checked: assignedDaysAgo + 3, approved: assignedDaysAgo + 2, assigned: assignedDaysAgo, provisioned: assignedDaysAgo - 1, closed: assignedDaysAgo - 2 },
      assets, emails: false,
    });
  }

  // In-stock and maintenance/retired inventory
  for (let i = 0; i < 3; i++) await seedDevAsset('case_pc', 'in_stock', null, { location: 'Singapore HQ — IT Store' });
  await seedDevAsset('case_pc', 'maintenance', null, { location: 'Singapore HQ — IT Workshop', notes: 'PSU replacement in progress.' });
  await seedDevAsset('case_pc', 'retired', null, { notes: 'Retired 2026 — end of life.' });
  for (let i = 0; i < 4; i++) await seedDevAsset('laptop', 'in_stock', null, { location: 'Singapore HQ — IT Store' });
  await seedDevAsset('laptop', 'maintenance', null, { location: 'Singapore HQ — IT Workshop', notes: 'Keyboard replacement.' });
  for (let i = 0; i < 6; i++) await seedDevAsset('monitor', 'in_stock', null, { location: 'Singapore HQ — IT Store' });
  await seedDevAsset('monitor', 'maintenance', null, { location: 'Singapore HQ — IT Workshop', notes: 'Flickering panel — RMA pending.' });

  // Provisioned ThinClient for Minh (seeded provisioned ticket below) and one spare ThinClient in stock
  const minhThinClient = await seedDevAsset('thinclient', 'assigned', 'minh.tran@acme.com', {
    location: 'Acme Corp — assigned to employee', assignedDaysAgo: 4.5, provisionedDaysAgo: 4,
  });
  await seedDevAsset('thinclient', 'in_stock', null, { location: 'Singapore HQ — IT Store' });

  // Provisioning tickets in each active workflow stage (6. active + 1 cancelled)
  await seedDevTicket({
    employee: 'ethan.wright@acme.com', requester: 'ethan.wright@acme.com', reason: 'New joiner setup for January cohort',
    items: [{ deviceType: 'laptop', quantity: 1 }, { deviceType: 'monitor', quantity: 1 }],
    status: 'created', history: ['created'], actionDaysAgo: { created: 1 }, emails: true,
  });
  await seedDevTicket({
    employee: 'olivia.brown@acme.com', requester: 'sarah.kim@acme.com', reason: 'Second monitor for business analysis work',
    items: [{ deviceType: 'monitor', quantity: 1 }],
    status: 'checked', history: ['created', 'checked'], actionDaysAgo: { created: 3, checked: 2.5 }, emails: true,
  });
  await seedDevTicket({
    employee: 'yuki.tanaka@acme.com', requester: 'james.wilson@acme.com', reason: 'OJT sales operations workstation (ThinClient + monitor)',
    items: [{ deviceType: 'thinclient', quantity: 1 }, { deviceType: 'monitor', quantity: 1 }],
    status: 'approved', history: ['created', 'checked', 'approved'], actionDaysAgo: { created: 4, checked: 3.5, approved: 3 },
    emails: true, approveNote: 'Approved for OJT sales operations workstation',
  });
  const lucasMonitor = await seedDevAsset('monitor', 'reserved', 'lucas.meyer@acme.com', {
    location: 'Acme Corp — reserved for employee', assignedDaysAgo: 0.5,
  });
  await seedDevTicket({
    employee: 'lucas.meyer@acme.com', requester: 'marcus.johnson@acme.com', reason: 'Second monitor for development work',
    items: [{ deviceType: 'monitor', quantity: 1 }],
    status: 'assigned', history: ['created', 'checked', 'approved', 'assigned'], actionDaysAgo: { created: 2, checked: 1.5, approved: 1, assigned: 0.5 },
    assets: [lucasMonitor], emails: true, approveNote: 'Within quota (2/2 monitors)',
  });
  await seedDevTicket({
    employee: 'minh.tran@acme.com', requester: 'marcus.johnson@acme.com', reason: 'ThinClient for QA testing station',
    items: [{ deviceType: 'thinclient', quantity: 1 }],
    status: 'provisioned', history: ['created', 'checked', 'approved', 'assigned', 'provisioned'], actionDaysAgo: { created: 6, checked: 5.5, approved: 5, assigned: 4.5, provisioned: 4 },
    assets: [minhThinClient], emails: true, approveNote: 'Adds +1 monitor allowance while ThinClient is held',
  });
  await seedDevTicket({
    employee: 'noah.williams@acme.com', requester: 'noah.williams@acme.com', reason: 'Requested laptop instead of desktop',
    items: [{ deviceType: 'laptop', quantity: 1 }],
    status: 'cancelled', history: ['created', 'checked', 'approved', 'cancelled'], actionDaysAgo: { created: 5, checked: 4.5, approved: 4, cancelled: 3.5 },
    emails: true, cancelReason: 'Manager requested a Case PC instead — will raise a new ticket',
  });

  // ───────────────────────────── Telegram mock ─────────────────────────────
  console.log('→ Seeding Telegram…');
  const tgBotsDefs: { username: string; botId: number; firstName: string; lastName: string; token: string; description: string; owner: string; createdDaysAgo: number }[] = [
    { username: 'acme_helpdesk_bot', botId: 7001001, firstName: 'Acme Helpdesk', lastName: 'Bot', token: '7001001:ACME-HELPDESK-9f2c1a7b', description: 'Acme IT helpdesk bot — device, access and incident requests.', owner: 'david.okafor@acme.com', createdDaysAgo: 60 },
    { username: 'acme_hr_bot', botId: 7001002, firstName: 'Acme HR Assistant', lastName: 'Bot', token: '7001002:ACME-HR-4d8e2f6a', description: 'HR assistant — leave balances, policies and onboarding questions.', owner: 'hannah.lee@acme.com', createdDaysAgo: 55 },
    { username: 'acme_training_bot', botId: 7001003, firstName: 'Acme Training Bot', lastName: 'Bot', token: '7001003:ACME-LMS-7b3c9d1e', description: 'Training assistant — courses, exams, classes and certificates.', owner: 'priya.sharma@acme.com', createdDaysAgo: 45 },
  ];
  const tgBots: Record<string, { id: number; botId: number; username: string; firstName: string; lastName: string }> = {};
  for (const b of tgBotsDefs) {
    const r = await db.query(
      `INSERT INTO tg_bots (bot_id, username, first_name, last_name, token, description, owner_email, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$8) RETURNING id`,
      [b.botId, b.username, b.firstName, b.lastName, b.token, b.description, b.owner, ago({ d: b.createdDaysAgo })],
    );
    tgBots[b.username] = { id: r.rows[0].id, botId: b.botId, username: b.username, firstName: b.firstName, lastName: b.lastName };
  }
  const tgUserRows = await db.query(`SELECT id, email, name FROM users`);
  const tgUserByEmail: Record<string, { id: number; email: string; name: string; username: string; firstName: string; lastName: string; telegramId: number }> = {};
  for (const u of tgUserRows.rows) {
    const parts = String(u.name).trim().split(/\s+/);
    const username = String(u.email).split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'user';
    tgUserByEmail[u.email] = {
      id: Number(u.id), email: u.email, name: u.name, username,
      firstName: parts[0] || 'User', lastName: parts.slice(1).join(' '), telegramId: 5000000 + Number(u.id),
    };
  }

  type TgChatDef = {
    key: string; chatId: number; type: string; title: string; topic: string;
    users: { email: string; role?: string }[]; bots: { username: string; role?: string }[];
    messageSeq: number; lastAt: Date | null;
  };
  const tgChatDefs: TgChatDef[] = [
    {
      key: 'alex-helpdesk', chatId: 700000101, type: 'private', title: '', topic: '',
      users: [{ email: 'alex.chen@acme.com' }], bots: [{ username: 'acme_helpdesk_bot' }], messageSeq: 0, lastAt: null,
    },
    {
      key: 'priya-hr', chatId: 700000102, type: 'private', title: '', topic: '',
      users: [{ email: 'priya.sharma@acme.com' }], bots: [{ username: 'acme_hr_bot' }], messageSeq: 0, lastAt: null,
    },
    {
      key: 'lucas-training', chatId: 700000103, type: 'private', title: '', topic: '',
      users: [{ email: 'lucas.meyer@acme.com' }], bots: [{ username: 'acme_training_bot' }], messageSeq: 0, lastAt: null,
    },
    {
      key: 'eng-oncall', chatId: -700000201, type: 'supergroup', title: 'Engineering On-call', topic: 'Production incidents & on-call handover',
      users: [
        { email: 'priya.sharma@acme.com', role: 'admin' }, { email: 'marcus.johnson@acme.com' }, { email: 'diego.morales@acme.com' },
        { email: 'emily.zhang@acme.com' }, { email: 'noah.williams@acme.com' }, { email: 'david.okafor@acme.com' },
      ],
      bots: [{ username: 'acme_helpdesk_bot' }], messageSeq: 0, lastAt: null,
    },
  ];
  for (const c of tgChatDefs) {
    const createdAt = ago({ d: c.type === 'private' ? 20 : 30 });
    const r = await db.query(
      `INSERT INTO tg_chats (chat_id, type, title, topic, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5) RETURNING id`,
      [c.chatId, c.type, c.title, c.topic, createdAt],
    );
    (c as any).internalId = Number(r.rows[0].id);
    for (const u of c.users) {
      await db.query(`INSERT INTO tg_chat_members (chat_id, member_type, user_email, role) VALUES ($1,'user',$2,$3)`, [(c as any).internalId, u.email, u.role || 'member']);
    }
    for (const b of c.bots) {
      await db.query(`INSERT INTO tg_chat_members (chat_id, member_type, bot_id, role) VALUES ($1,'bot',$2,$3)`, [(c as any).internalId, tgBots[b.username].id, b.role || 'member']);
    }
  }

  function tgBotTelegramUser(username: string) {
    const b = tgBots[username];
    return { id: b.botId, is_bot: true, first_name: b.firstName, ...(b.lastName ? { last_name: b.lastName } : {}), username: b.username };
  }
  function tgUserTelegramUser(email: string) {
    const u = tgUserByEmail[email];
    return { id: u.telegramId, is_bot: false, first_name: u.firstName, ...(u.lastName ? { last_name: u.lastName } : {}), username: u.username };
  }
  function tgChatObjectForBot(c: TgChatDef, viewerBotUsername: string) {
    if (c.type === 'private') {
      const u = tgUserByEmail[c.users[0].email];
      return { id: c.chatId, type: 'private', first_name: u.firstName, ...(u.lastName ? { last_name: u.lastName } : {}), username: u.username };
    }
    return { id: c.chatId, type: c.type, title: c.title };
  }
  async function seedTgMessage(c: TgChatDef, from: { type: 'user'; email: string } | { type: 'bot'; username: string }, text: string, at: Date, pendingUpdate = false) {
    c.messageSeq++;
    const messageId = c.messageSeq;
    const fromUserEmail = from.type === 'user' ? from.email : null;
    const fromBotRef = from.type === 'bot' ? tgBots[from.username].id : null;
    await db.query(
      `INSERT INTO tg_messages (chat_id, message_id, from_type, from_user_email, from_bot_id, text, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [(c as any).internalId, messageId, from.type, fromUserEmail, fromBotRef, text, at],
    );
    c.lastAt = at;
    await db.query(`UPDATE tg_chats SET updated_at = $2 WHERE id = $1`, [(c as any).internalId, at]);
    if (pendingUpdate && from.type === 'user') {
      const fromObj = tgUserTelegramUser(from.email);
      for (const b of c.bots) {
        const payload = {
          message: {
            message_id: messageId, from: fromObj, chat: tgChatObjectForBot(c, b.username),
            date: Math.floor(at.getTime() / 1000), text,
          },
        };
        await db.query(
          `INSERT INTO tg_updates (bot_id, chat_id, message_row_id, update_type, payload, created_at)
           SELECT $1, $2, m.id, 'message', $3::jsonb, $4 FROM tg_messages m WHERE m.chat_id = $2 AND m.message_id = $5`,
          [tgBots[b.username].id, (c as any).internalId, JSON.stringify(payload), at, messageId],
        );
      }
    }
  }

  const cAlexHelpdesk = tgChatDefs.find((c) => c.key === 'alex-helpdesk')!;
  await seedTgMessage(cAlexHelpdesk, { type: 'user', email: 'alex.chen@acme.com' }, 'Hello', ago({ d: 2 }), false);
  await seedTgMessage(cAlexHelpdesk, { type: 'bot', username: 'acme_helpdesk_bot' }, "Hi Alex! I'm the Acme Helpdesk bot. How can I help you today?", ago({ d: 2, m: -1 }), false);
  await seedTgMessage(cAlexHelpdesk, { type: 'user', email: 'alex.chen@acme.com' }, 'Hi, my laptop is running slow after the update.', ago({ h: 5 }), true);

  const cPriyaHr = tgChatDefs.find((c) => c.key === 'priya-hr')!;
  await seedTgMessage(cPriyaHr, { type: 'bot', username: 'acme_hr_bot' }, 'Hello Priya! Ask me about leave balances, policies or onboarding.', ago({ d: 1 }), false);
  await seedTgMessage(cPriyaHr, { type: 'user', email: 'priya.sharma@acme.com' }, 'Can you check my remaining PTO days for 2026?', ago({ h: 3 }), true);

  const cLucasTraining = tgChatDefs.find((c) => c.key === 'lucas-training')!;
  await seedTgMessage(cLucasTraining, { type: 'bot', username: 'acme_training_bot' }, 'Hi Lucas! I can help with courses, exams, classes and certificates.', ago({ d: 1 }), false);
  await seedTgMessage(cLucasTraining, { type: 'user', email: 'lucas.meyer@acme.com' }, 'What exams do I still need to pass for FR-102?', ago({ h: 1 }), true);

  const cEngOncall = tgChatDefs.find((c) => c.key === 'eng-oncall')!;
  await seedTgMessage(cEngOncall, { type: 'user', email: 'marcus.johnson@acme.com' }, 'Deploy freeze starts tonight at 22:00 UTC.', ago({ d: 1 }), false);
  await seedTgMessage(cEngOncall, { type: 'user', email: 'priya.sharma@acme.com' }, '@acme_helpdesk_bot can you pin the incident runbook link?', ago({ h: 4 }), true);
  await seedTgMessage(cEngOncall, { type: 'user', email: 'diego.morales@acme.com' }, 'Payments API latency is back to normal after the cache warm-up.', ago({ h: 2 }), true);

  // Sync project sequences to max existing issue numbers
  for (const [key, p] of Object.entries(projects)) {
    await db.query(`UPDATE jira_projects SET issue_seq = GREATEST(issue_seq, $2) WHERE id = $1`, [p.id, p.seq]);
  }

  const counts = await db.query(`SELECT
    (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM emails) AS emails, (SELECT count(*) FROM jira_issues) AS issues,
    (SELECT count(*) FROM sp_items) AS sp_items, (SELECT count(*) FROM cal_events) AS events, (SELECT count(*) FROM chat_messages) AS chat_messages,
    (SELECT count(*) FROM doc_pages) AS pages, (SELECT count(*) FROM itsm_tickets) AS itsm_tickets, (SELECT count(*) FROM hr_time_off) AS time_off,
    (SELECT count(*) FROM crm_opportunities) AS opportunities, (SELECT count(*) FROM idn_apps) AS apps, (SELECT count(*) FROM api_keys) AS api_keys,
    (SELECT count(*) FROM trn_courses) AS courses, (SELECT count(*) FROM trn_exams) AS exams, (SELECT count(*) FROM trn_classes) AS classes,
    (SELECT count(*) FROM trn_enrollments) AS enrollments, (SELECT count(*) FROM trn_exam_results) AS exam_results,
    (SELECT count(*) FROM cp_competencies) AS competencies, (SELECT count(*) FROM cp_assessments) AS assessments,
    (SELECT count(*) FROM rm_rooms) AS rooms, (SELECT count(*) FROM rm_bookings) AS bookings,
    (SELECT count(*) FROM dev_assets) AS device_assets, (SELECT count(*) FROM dev_tickets) AS device_tickets, (SELECT count(*) FROM dev_ticket_assets) AS device_ticket_assets,
    (SELECT count(*) FROM tg_bots) AS telegram_bots, (SELECT count(*) FROM tg_chats) AS telegram_chats, (SELECT count(*) FROM tg_messages) AS telegram_messages, (SELECT count(*) FROM tg_updates) AS telegram_updates`);
  console.log('✓ Seed complete:', counts.rows[0]);
  await closeDb();
}

main().catch((err) => {
  console.error('Seed failed:', err?.message || err);
  if (err?.code === 'ECONNREFUSED') {
    console.error('Hint: PostgreSQL is not reachable. Check DATABASE_URL, or start one with:');
    console.error('  docker run -d --name mock-mcp-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=enterprise_mock -p 5432:5432 postgres:16-alpine');
  }
  console.error('Hint: unset DATABASE_URL to use the default SQLite database (~/.mock-mcp/mock-mcp.db), or set DATABASE_URL=sqlite:///path/to/file.db');
  process.exit(1);
});
