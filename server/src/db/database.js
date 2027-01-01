import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { env } from '../config/env.js';
import { createMemoryStore } from './memoryStore.js';

const { Pool } = pg;

/**
 * Shared PostgreSQL connection pool.
 * Use parameterized queries (`$1, $2, ...`) everywhere to prevent SQL injection.
 */
export const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: env.pgSsl ? { rejectUnauthorized: true } : false,
});

pool.on('error', (err) => {
  console.error('[postgres] unexpected idle client error', err);
});

const dbState = {
  connected: false,
  mode: 'disconnected', // 'postgres' | 'memory' | 'disconnected'
  error: null,
};

let memoryStore = null;

export function getDbState() {
  return { ...dbState };
}

export function setDbState(connected, error = null, mode = connected ? 'postgres' : 'disconnected') {
  dbState.connected = connected;
  dbState.error = error;
  dbState.mode = mode;
}

export function enableMemoryFallback(reason) {
  if (env.isProd) {
    throw new Error('In-memory database fallback is disabled in production.');
  }
  const persistPath =
    env.nodeEnv === 'test' ? null : path.resolve(process.cwd(), 'data', 'dev-store.json');
  memoryStore = createMemoryStore({ persistPath });
  setDbState(true, reason || null, 'memory');
}

export function query(text, params) {
  if (dbState.mode === 'memory' && memoryStore) {
    return memoryStore.query(text, params);
  }
  return pool.query(text, params);
}

export function getClient() {
  if (dbState.mode === 'memory' && memoryStore) {
    return memoryStore.connect();
  }
  return pool.connect();
}

/**
 * Verifies the database connection and applies `schema.sql` (idempotent).
 */
export async function initDb() {
  const schemaPath = new URL('./schema.sql', import.meta.url);
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  const client = await pool.connect();
  try {
    await client.query(schemaSql);
    memoryStore = null;
    setDbState(true, null, 'postgres');
    console.log('[postgres] connected and schema initialized');
  } catch (err) {
    setDbState(false, err.message, 'disconnected');
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  setDbState(false, null, 'disconnected');
  await pool.end();
}
