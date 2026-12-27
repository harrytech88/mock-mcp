import pg from 'pg';
import type { QueryResultRow } from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

// PostgreSQL type parsers: DATE → 'YYYY-MM-DD' string, NUMERIC → JS number.
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1700, (v: string) => parseFloat(v));

export type DbDialect = 'postgres' | 'sqlite';

export interface ResolvedDb {
  dialect: DbDialect;
  /** Human readable target (password masked). */
  display: string;
  sqlitePath?: string;
  postgresUrl?: string;
}

export const DEFAULT_SQLITE_PATH = path.join(os.homedir(), '.mock-mcp', 'mock-mcp.db');

function expandHome(p: string): string {
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

/**
 * Resolve the database backend from the environment:
 *   - DATABASE_URL unset                        → SQLite at $MOCK_MCP_DB_PATH or ~/.mock-mcp/mock-mcp.db  (default)
 *   - DATABASE_URL=postgres(ql)://…             → PostgreSQL
 *   - DATABASE_URL=sqlite:///abs/path.db        → SQLite file (also accepts sqlite:/path or a bare *.db path)
 */
export function resolveDbConfig(env: NodeJS.ProcessEnv = process.env): ResolvedDb {
  const raw = (env.DATABASE_URL || '').trim();
  if (!raw) {
    const p = path.resolve(expandHome((env.MOCK_MCP_DB_PATH || '').trim() || DEFAULT_SQLITE_PATH));
    return { dialect: 'sqlite', sqlitePath: p, display: `SQLite (${p})` };
  }
  if (/^postgres(ql)?:\/\//i.test(raw)) {
    const masked = raw.replace(/:\/\/([^:@/]+):([^@/]+)@/, '://$1:***@');
    return { dialect: 'postgres', postgresUrl: raw, display: `PostgreSQL (${masked})` };
  }
  let p = raw;
  if (/^sqlite:/i.test(raw)) {
    p = raw.replace(/^sqlite:\/\//i, '').replace(/^sqlite:/i, '');
  } else if (!/[./\\]/.test(raw)) {
    throw new Error(`Unsupported DATABASE_URL "${raw}". Use a postgresql:// URL or sqlite:///path/to/file.db (or unset it to use the default SQLite database).`);
  }
  if (!p) throw new Error('Empty SQLite path in DATABASE_URL (expected sqlite:///path/to/file.db)');
  // sqlite:///C:/data/db.sqlite on Windows → "/C:/data/db.sqlite"
  if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);
  const resolved = p === ':memory:' ? p : path.resolve(expandHome(p));
  return { dialect: 'sqlite', sqlitePath: resolved, display: `SQLite (${resolved})` };
}

export function dbDialect(): DbDialect {
  return resolveDbConfig().dialect;
}

export function isSqlite(): boolean {
  return dbDialect() === 'sqlite';
}

const globalForDb = globalThis as unknown as {
  __enterpriseMockPool?: pg.Pool;
  __enterpriseMockSqlite?: Promise<DatabaseSyncType>;
};

export function getPool(): pg.Pool {
  if (!globalForDb.__enterpriseMockPool) {
    const cfg = resolveDbConfig();
    if (cfg.dialect !== 'postgres') throw new Error('PostgreSQL pool requested but DATABASE_URL does not point to PostgreSQL');
    globalForDb.__enterpriseMockPool = new pg.Pool({
      connectionString: cfg.postgresUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalForDb.__enterpriseMockPool;
}

async function getSqlite(): Promise<DatabaseSyncType> {
  const cfg = resolveDbConfig();
  if (cfg.dialect !== 'sqlite') throw new Error('SQLite connection requested but DATABASE_URL points to PostgreSQL');
  if (!globalForDb.__enterpriseMockSqlite) {
    globalForDb.__enterpriseMockSqlite = (async () => {
      let DatabaseSync: typeof DatabaseSyncType;
      try {
        // Loaded lazily so PostgreSQL mode still works on Node.js 20 (node:sqlite appeared in Node 22.5+).
        ({ DatabaseSync } = await import('node:sqlite'));
      } catch {
        throw new Error('SQLite storage requires Node.js >= 22.13 (node:sqlite). Upgrade Node.js, or use PostgreSQL via DATABASE_URL=postgresql://…');
      }
      const p = cfg.sqlitePath!;
      if (p !== ':memory:') fs.mkdirSync(path.dirname(p), { recursive: true });
      const db = new DatabaseSync(p);
      db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      if (p !== ':memory:') {
        try {
          db.exec('PRAGMA journal_mode = WAL;');
        } catch {
          /* some filesystems do not support WAL — fall back to the default journal */
        }
      }
      return db;
    })().catch((err) => {
      globalForDb.__enterpriseMockSqlite = undefined;
      throw err;
    });
  }
  return globalForDb.__enterpriseMockSqlite;
}

/* ───────────────────────────── SQLite translation layer ───────────────────────────── */

/** Columns stored as JSON text in SQLite (jsonb in PostgreSQL) — parsed back into JS values on read. */
const JSON_FIELDS = new Set(['toEmails', 'ccEmails', 'bccEmails', 'attachments', 'labels', 'tags', 'reactions', 'scopes', 'amenities', 'attendees', 'courseCodes', 'checkResult', 'details', 'payload']);
/** Columns computed as booleans in PostgreSQL but returned as 0/1 integers by SQLite. */
const BOOLEAN_FIELDS = new Set(['isRead', 'isStarred', 'isDeleted', 'hasContent', 'allDay', 'isOnline', 'isPrivate', 'isDm', 'isMember', 'slaBreached', 'isWorkNote']);

const SQLITE_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function toSqliteValue(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function convertSqliteRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (JSON_FIELDS.has(k) && typeof v === 'string') {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else if (BOOLEAN_FIELDS.has(k) && v !== null && v !== undefined) {
      out[k] = Boolean(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Translate the PostgreSQL-flavoured SQL used by the service layer into SQLite SQL:
 *   - `now() - interval 'N days'` → ISO-8601 UTC timestamp expression
 *   - `::jsonb`, `::int`, `::text`, `::bigint`, `::float8`, `::numeric`, `::boolean` casts → removed
 *   - `ILIKE` → `LIKE` (case-insensitive for ASCII by default in SQLite)
 *   - `x = ANY($n)` → `x IN (SELECT value FROM json_each($n))` (array bound as JSON)
 *   - `GREATEST(a, b)` → `MAX(a, b)` (scalar max in SQLite)
 *   - `now()` → strftime(...) ISO timestamp matching JS Date.toISOString()
 *   - positional placeholders `$n` → `?`, with parameters bound in order of appearance
 */
export function translateSqlToSqlite(sql: string): { sql: string; paramOrder: number[] } {
  let out = sql;

  // now() ± interval 'N unit(s)'  (before the generic now() replacement)
  out = out.replace(
    /now\(\)\s*([+-])\s*interval\s*'(\d+)\s+(day|days|hour|hours|minute|minutes)'/gi,
    (_m, sign: string, n: string, unit: string) => {
      const norm = unit.toLowerCase().replace(/s$/, '');
      return `strftime('%Y-%m-%dT%H:%M:%fZ','now','${sign}${n} ${norm}')`;
    },
  );

  out = out.replace(/\bGREATEST\s*\(/gi, 'MAX(');
  out = out.replace(/\bILIKE\b/gi, 'LIKE');

  // x = ANY($n) → x IN (SELECT value FROM json_each($n))
  out = out.replace(
    /([A-Za-z_][\w.]*(?:\s*\([^()]*\))?)\s*=\s*ANY\s*\(\s*\$(\d+)\s*\)/gi,
    (_m, col: string, idx: string) => `${col.replace(/\s+/g, '')} IN (SELECT value FROM json_each($${idx}))`,
  );

  // PostgreSQL type casts (outside of string literals they only appear after columns/params/literals)
  out = out.replace(/::\s*(jsonb|json|int|integer|text|float8|numeric|bigint|boolean|timestamptz|date)\b/gi, '');

  // Remaining now()
  out = out.replace(/\bnow\s*\(\s*\)/gi, SQLITE_NOW);

  // Placeholders $n → ? (skip string literals), recording bind order
  let result = '';
  const paramOrder: number[] = [];
  let i = 0;
  while (i < out.length) {
    const ch = out[i];
    if (ch === "'") {
      let j = i + 1;
      while (j < out.length) {
        if (out[j] === "'") {
          if (out[j + 1] === "'") j += 2;
          else {
            j++;
            break;
          }
        } else j++;
      }
      result += out.slice(i, j);
      i = j;
    } else if (ch === '$' && /\d/.test(out[i + 1] || '')) {
      let j = i + 1;
      while (j < out.length && /\d/.test(out[j])) j++;
      paramOrder.push(Number(out.slice(i + 1, j)));
      result += '?';
      i = j;
    } else {
      result += ch;
      i++;
    }
  }
  return { sql: result, paramOrder };
}

/* ───────────────────────────── public query API ───────────────────────────── */

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const cfg = resolveDbConfig();
  if (cfg.dialect === 'postgres') {
    const res = await getPool().query(text, params as any[]);
    return res.rows;
  }
  const db = await getSqlite();
  const { sql, paramOrder } = translateSqlToSqlite(text);
  const binds = paramOrder.map((idx) => toSqliteValue(params[idx - 1]));
  const stmt = db.prepare(sql);
  const rows = stmt.all(...(binds as any[])) as Record<string, unknown>[];
  return rows.map(convertSqliteRow) as T[];
}

export async function one<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Execute a multi-statement SQL script (used for schema.sql / schema.sqlite.sql). No parameters. */
export async function exec(sqlScript: string): Promise<void> {
  const cfg = resolveDbConfig();
  if (cfg.dialect === 'postgres') {
    await getPool().query(sqlScript);
    return;
  }
  const db = await getSqlite();
  db.exec(sqlScript);
}

export interface TxClient {
  query<T extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export async function tx<T>(fn: (client: TxClient) => Promise<T>): Promise<T> {
  const cfg = resolveDbConfig();
  if (cfg.dialect === 'postgres') {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const txClient: TxClient = { query: (text, params = []) => client.query(text, params as any[]) as Promise<any> };
      const result = await fn(txClient);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  const db = await getSqlite();
  db.exec('BEGIN');
  try {
    const txClient: TxClient = { query: async (text, params = []) => ({ rows: await query(text, params) }) };
    const result = await fn(txClient);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore rollback errors */
    }
    throw err;
  }
}

/** Close pooled connections (used by CLI scripts / seed). */
export async function closeDb(): Promise<void> {
  if (globalForDb.__enterpriseMockPool) {
    const pool = globalForDb.__enterpriseMockPool;
    globalForDb.__enterpriseMockPool = undefined;
    await pool.end();
  }
  if (globalForDb.__enterpriseMockSqlite) {
    const pending = globalForDb.__enterpriseMockSqlite;
    globalForDb.__enterpriseMockSqlite = undefined;
    try {
      const db = await pending;
      db.close();
    } catch {
      /* ignore */
    }
  }
}

/** Build a parameterised IN clause: returns { clause, params } (kept for ad-hoc queries). */
export function inClause(values: unknown[], startIndex = 1): { clause: string; params: unknown[] } {
  const params = [...values];
  const placeholders = values.map((_, i) => `$${startIndex + i}`);
  return { clause: placeholders.join(', '), params };
}
