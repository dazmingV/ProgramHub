#!/usr/bin/env node
// Execute a SQL migration file against the development database.
// Usage: node scripts/apply-sql.mjs <sql-file>
// Reads SUDA_DATABASE_URL from .env.local. Intended for environments
// without psql or lark-cli (db-execute).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import postgres from 'postgres';

const rootDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

const loadEnvFile = (filePath) => {
  const entries = {};
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/u.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) continue;
    const value = match[2].replace(/^["']|["']$/gu, '');
    if (value.length > 0) entries[match[1]] = value;
  }
  return entries;
};

const sqlFile = process.argv[2];
if (sqlFile === undefined) {
  console.error('Usage: node scripts/apply-sql.mjs <sql-file>');
  process.exit(2);
}

const env = { ...loadEnvFile(resolve(rootDir, '.env.local')), ...process.env };
const databaseUrl = env.SUDA_DATABASE_URL;
if (databaseUrl === undefined) {
  console.error('SUDA_DATABASE_URL is not set in .env.local or environment');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1 });
try {
  const content = readFileSync(resolve(process.cwd(), sqlFile), 'utf8');
  // The development database proxy rejects multi-statement requests and
  // explicit transaction control, so execute statements one by one.
  const statements = content
    .split(/;\s*(?:\n|$)/u)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
    .filter((statement) => !/^(BEGIN|COMMIT|START TRANSACTION)$/iu.test(statement));
  for (const statement of statements) {
    await sql.unsafe(statement);
  }
  console.log(`Applied ${sqlFile} (${statements.length} statements)`);
} finally {
  await sql.end();
}
