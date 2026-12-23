#!/usr/bin/env node
/**
 * Generates src/lib/schema.sqlite.sql from src/lib/schema.sql (the PostgreSQL DDL) so both backends
 * share one source of truth. Run automatically by `npm run db:sqlite-schema` (and the packaging script).
 *
 * Type mapping: SERIAL PK → INTEGER PRIMARY KEY AUTOINCREMENT · TIMESTAMPTZ/DATE → TEXT (ISO-8601 strings)
 * JSONB → TEXT (JSON strings) · BOOLEAN → INTEGER (0/1) · NUMERIC/BIGINT/INT → REAL/INTEGER.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src/lib/schema.sql');
const dest = path.join(root, 'src/lib/schema.sqlite.sql');

const NOW_SQLITE = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
let s = fs.readFileSync(src, 'utf8');

// 1) DROP TABLE ... CASCADE block → PRAGMA + one DROP per table
const dropRe = /DROP TABLE IF EXISTS([\s\S]*?)CASCADE;/;
const m = dropRe.exec(s);
if (!m) throw new Error('DROP TABLE block not found in schema.sql');
const tables = m[1].split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);
const drops = ['PRAGMA foreign_keys = OFF;', ...tables.map((t) => `DROP TABLE IF EXISTS ${t};`), ''].join('\n');
s = s.replace(dropRe, drops);

// 2) Types & defaults
s = s.replace(/SERIAL PRIMARY KEY/g, 'INTEGER PRIMARY KEY AUTOINCREMENT');
s = s.replace(/TIMESTAMPTZ/g, 'TEXT');
s = s.replace(/DEFAULT now\(\)/g, `DEFAULT ${NOW_SQLITE}`);
s = s.replace(/JSONB/g, 'TEXT');
s = s.replace(/::jsonb/g, '');
s = s.replace(/\bBOOLEAN\b/g, 'INTEGER');
s = s.replace(/DEFAULT false\b/g, 'DEFAULT 0');
s = s.replace(/DEFAULT true\b/g, 'DEFAULT 1');
s = s.replace(/NUMERIC(?:\(\d+,\s*\d+\))?/g, 'REAL');
s = s.replace(/\bBIGINT\b/g, 'INTEGER');
s = s.replace(/\bINT\b/g, 'INTEGER');
s = s.replace(/\bDATE\b/g, 'TEXT');

// 3) Header + footer
const header = `-- Enterprise Mock Suite — database schema (SQLite)
-- AUTO-GENERATED from src/lib/schema.sql by scripts/gen-sqlite-schema.mjs — do not edit by hand.
-- Safe to re-run: drops and recreates all tables.
`;
s = s.replace(/^--[^\n]*\n--[^\n]*\n/, header);
s = s.trimEnd() + '\n\nPRAGMA foreign_keys = ON;\n';

if (/\b(SERIAL|JSONB|TIMESTAMPTZ|BOOLEAN|BIGINT|NUMERIC)\b/.test(s) || /::jsonb|DEFAULT now\(\)/.test(s)) {
  throw new Error('PostgreSQL-only tokens remain in generated SQLite schema');
}
fs.writeFileSync(dest, s);
const tableCount = (s.match(/CREATE TABLE/g) || []).length;
console.log(`✓ Wrote ${path.relative(root, dest)} (${tableCount} tables, ${tables.length} drops)`);
