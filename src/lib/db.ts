import pg from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';

// Return DATE columns as plain 'YYYY-MM-DD' strings and NUMERIC as JS numbers.
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1700, (v: string) => parseFloat(v));

const DEFAULT_URL = 'postgresql://chamhoc:chamhoc@127.0.0.1:55432/enterprise_mock';

const globalForDb = globalThis as unknown as { __enterpriseMockPool?: pg.Pool };

export function getPool(): pg.Pool {
  if (!globalForDb.__enterpriseMockPool) {
    globalForDb.__enterpriseMockPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL || DEFAULT_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalForDb.__enterpriseMockPool;
}

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await getPool().query<T>(text, params as any[]);
  return res.rows;
}

export async function one<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Build a parameterised IN clause: returns { clause, params } */
export function inClause(values: unknown[], startIndex = 1): { clause: string; params: unknown[] } {
  const params = [...values];
  const placeholders = values.map((_, i) => `$${startIndex + i}`);
  return { clause: placeholders.join(', '), params };
}
