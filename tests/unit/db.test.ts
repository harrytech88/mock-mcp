import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';
import { DEFAULT_SQLITE_PATH, inClause, resolveDbConfig, translateSqlToSqlite } from '../../src/lib/db';

const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

describe('resolveDbConfig', () => {
  test('defaults to SQLite in the home directory', () => {
    assert.deepEqual(resolveDbConfig(env({})), { dialect: 'sqlite', sqlitePath: DEFAULT_SQLITE_PATH, display: `SQLite (${DEFAULT_SQLITE_PATH})` });
  });
  test('MOCK_MCP_DB_PATH overrides the default file', () => {
    assert.equal(resolveDbConfig(env({ MOCK_MCP_DB_PATH: '/data/a.db' })).sqlitePath, path.resolve('/data/a.db'));
  });
  test('accepts sqlite URLs, bare paths and :memory:', () => {
    assert.equal(resolveDbConfig(env({ DATABASE_URL: 'sqlite:///data/a.db' })).sqlitePath, path.resolve('/data/a.db'));
    assert.equal(resolveDbConfig(env({ DATABASE_URL: './a.db' })).sqlitePath, path.resolve('a.db'));
    assert.equal(resolveDbConfig(env({ DATABASE_URL: 'sqlite::memory:' })).sqlitePath, ':memory:');
  });
  test('masks the PostgreSQL password in the display string only', () => {
    const cfg = resolveDbConfig(env({ DATABASE_URL: 'postgresql://bob:s3cret@db:5432/app' }));
    assert.equal(cfg.dialect, 'postgres');
    assert.equal(cfg.postgresUrl, 'postgresql://bob:s3cret@db:5432/app');
    assert.equal(cfg.display, 'PostgreSQL (postgresql://bob:***@db:5432/app)');
  });
  test('rejects values that are neither a URL nor a path', () => {
    assert.throws(() => resolveDbConfig(env({ DATABASE_URL: 'mysql' })), /Unsupported DATABASE_URL/);
    assert.throws(() => resolveDbConfig(env({ DATABASE_URL: 'sqlite://' })), /Empty SQLite path/);
  });
});

describe('translateSqlToSqlite', () => {
  test('binds placeholders in order of appearance, including repeats', () => {
    assert.deepEqual(translateSqlToSqlite('UPDATE t SET a = $2, b = $10 WHERE id = $1 OR a = $2'), {
      sql: 'UPDATE t SET a = ?, b = ? WHERE id = ? OR a = ?',
      paramOrder: [2, 10, 1, 2],
    });
  });
  test('leaves $n inside string literals alone, including escaped quotes', () => {
    assert.deepEqual(translateSqlToSqlite("SELECT 'it''s $1', $1"), { sql: "SELECT 'it''s $1', ?", paramOrder: [1] });
  });
  test('removes casts and maps ILIKE and GREATEST', () => {
    assert.equal(translateSqlToSqlite('SELECT GREATEST(a::int, 0) FROM t WHERE b::text ILIKE $1').sql, 'SELECT MAX(a, 0) FROM t WHERE b LIKE ?');
  });
  test('turns = ANY($n) into a json_each subquery', () => {
    assert.deepEqual(translateSqlToSqlite('lower(u.email) = ANY($1)'), { sql: 'lower(u.email) IN (SELECT value FROM json_each(?))', paramOrder: [1] });
  });
  test('translates now() with and without an interval', () => {
    assert.equal(translateSqlToSqlite("now() - interval '7 days'").sql, "strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 day')");
    assert.equal(translateSqlToSqlite('now()').sql, "strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  });
});

test('inClause numbers placeholders from the start index', () => {
  assert.deepEqual(inClause(['a', 'b'], 3), { clause: '$3, $4', params: ['a', 'b'] });
});
