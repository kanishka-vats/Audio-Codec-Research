import { join } from 'node:path';
import { createApp } from '../src/server/app.ts';
import type { Asset } from '../src/server/bundle.ts';
import type { Config } from '../src/server/context.ts';
import { ConflictError, type Db, type Files, type Tables } from '../src/server/db.ts';

type Row = Record<string, unknown>;

const UNIQUE: Partial<Record<keyof Tables, string[][]>> = {
  participant_keys: [['key']],
  sessions: [['key_id']],
  recordings: [['session_id', 'item']],
  listening_trials: [['block_id', 'trial_no']],
  listening_responses: [['session_id', 'trial_id']],
};

/** Mirrors the column defaults in the SQL migration. */
const DEFAULTS: Partial<Record<keyof Tables, () => Row>> = {
  participant_keys: () => ({
    label: '', list: null, order_no: null, block_id: null, self_speaker_key_id: null, parent_key_id: null,
    items_subset: null, notes: '', created_at: new Date().toISOString(), revoked_at: null,
  }),
  sessions: () => ({
    started_at: new Date().toISOString(), completed_at: null, last_seen_at: new Date().toISOString(), user_agent: '',
    track_settings: [], audio_context_rate: null, capture_method: null, background: null, completion_code: null,
  }),
  recordings: () => ({ flags: [], status: 'pending', admin_note: '', uploaded_at: new Date().toISOString() }),
  listening_responses: () => ({ answered_at: new Date().toISOString() }),
  admin_audit_log: () => ({ created_at: new Date().toISOString() }),
};

export function memoryBackend(origin: string) {
  const tables = new Map<string, Row[]>();
  const stored = new Map<string, Uint8Array>();
  const rowsOf = (name: string) => tables.get(name) ?? tables.set(name, []).get(name)!;
  const matches = (row: Row, filter: object) =>
    Object.entries(filter).every(([k, v]) => (Array.isArray(v) ? v.includes(row[k]) : row[k] === v));
  const copy = <T>(rows: Row[]) => structuredClone(rows) as T;

  const db: Db = {
    async select(table, filter = {}) {
      return copy(rowsOf(table).filter((r) => matches(r, filter)));
    },
    async insert(table, values) {
      const added: Row[] = [];
      for (const value of values) {
        const row: Row = { id: crypto.randomUUID(), ...DEFAULTS[table]?.(), ...structuredClone(value as Row) };
        for (const columns of UNIQUE[table] ?? []) {
          if ([...rowsOf(table), ...added].some((other) => columns.every((c) => other[c] === row[c])))
            throw new ConflictError(`duplicate ${table}(${columns.join(',')})`);
        }
        added.push(row);
      }
      rowsOf(table).push(...added);
      return copy(added);
    },
    async update(table, filter, patch) {
      const found = rowsOf(table).filter((r) => matches(r, filter));
      for (const row of found) Object.assign(row, structuredClone(patch));
      return copy(found);
    },
    async delete(table, filter) {
      tables.set(table, rowsOf(table).filter((r) => !matches(r, filter)));
    },
  };

  const files: Files = {
    signedUploadUrl: async (path) => `${origin}/mem/${path}`,
    signedUrl: async (path, seconds) => `${origin}/mem/${path}?expires=${seconds}`,
    read: async (path) => stored.get(path) ?? null,
    write: async (path, bytes) => void stored.set(path, bytes),
  };

  return { db, files, stored };
}

export const testConfig: Config = {
  adminUsername: 'admin',
  adminPassword: 'test-password',
  sessionSecret: 'test-secret-that-is-at-least-32-characters',
  publicBaseUrl: 'http://localhost:3000',
  trustProxy: false,
  consentPath: join(import.meta.dir, 'fixtures', 'consent.md'),
  stimuliPath: join(import.meta.dir, '..', '..', 'data', 'reading_orders.csv'),
};

export function testApp(config: Partial<Config> = {}, assets = new Map<string, Asset>(), origin = 'http://localhost:3000') {
  const backend = memoryBackend(origin);
  const app = createApp({ ...backend, config: { ...testConfig, ...config } }, assets, origin);
  return { app, ...backend };
}
