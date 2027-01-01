import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { closeDb, exec, query } from '../../../src/lib/db';

const SCHEMA_DIR = path.join(import.meta.dirname, '../../../src/lib');

/**
 * Create an empty, throwaway database with the real schema and a few users, and point the app at it.
 *
 * SQLite temp file by default. When TEST_DATABASE_URL is a PostgreSQL URL, a uniquely named database is
 * created on that server and dropped afterwards. An existing database is never touched, and DATABASE_URL
 * from the caller's environment is ignored.
 *
 * Call this before importing any service: some of them read the dialect at import time.
 */
export async function createTestDb(): Promise<() => Promise<void>> {
  const server = process.env.TEST_DATABASE_URL;
  let drop: () => Promise<void>;
  if (server) {
    const name = `mock_mcp_test_${randomBytes(6).toString('hex')}`;
    const admin = async (sql: string) => {
      const client = new pg.Client({ connectionString: server });
      await client.connect();
      try { await client.query(sql); } finally { await client.end(); }
    };
    await admin(`CREATE DATABASE ${name}`);
    const url = new URL(server);
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    drop = () => admin(`DROP DATABASE ${name}`);
  } else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-mcp-test-'));
    process.env.DATABASE_URL = `sqlite://${path.join(dir, 'test.db')}`;
    drop = async () => fs.rmSync(dir, { recursive: true, force: true });
  }

  await exec(fs.readFileSync(path.join(SCHEMA_DIR, server ? 'schema.sql' : 'schema.sqlite.sql'), 'utf8'));
  for (const [email, name] of [
    ['alex.chen@acme.com', 'Alex Chen'],
    ['priya.sharma@acme.com', 'Priya Sharma'],
    ['marcus.johnson@acme.com', 'Marcus Johnson'],
    ['david.okafor@acme.com', 'David Okafor'],
  ]) {
    await query('INSERT INTO users (email, name) VALUES ($1, $2)', [email, name]);
  }
  return async () => {
    await closeDb();
    await drop();
  };
}

/** Matcher for assert.rejects / assert.throws: an AppError with this HTTP status and message. */
export const appError = (status: number, message: RegExp) => (err: any) => {
  if (err?.name !== 'AppError') throw err;
  if (err.status !== status || !message.test(err.message)) {
    throw new Error(`Expected AppError ${status} ${message}, got ${err.status} "${err.message}"`);
  }
  return true;
};
