import { createClient } from '@supabase/supabase-js';
import { ConflictError, type Db, type Files, type Tables } from './db.ts';

const BUCKET = 'audio';
const PAGE = 1000;

export function supabaseBackend(url: string, secretKey: string): { db: Db; files: Files } {
  const client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = client.storage.from(BUCKET);

  const fail = (what: string, error: { message: string; code?: string }): never => {
    if (error.code === '23505') throw new ConflictError(error.message);
    throw new Error(`Supabase ${what}: ${error.message}`);
  };

  interface Filterable {
    eq(column: string, value: unknown): Filterable;
    in(column: string, values: unknown[]): Filterable;
    is(column: string, value: null): Filterable;
  }

  const where = <Q>(query: Q, filter: object): Q => {
    // The builder's own generics do not survive reassignment in a loop; it returns itself.
    let q = query as unknown as Filterable;
    for (const [column, value] of Object.entries(filter)) {
      if (Array.isArray(value)) q = q.in(column, value);
      else if (value === null) q = q.is(column, null);
      else q = q.eq(column, value);
    }
    return q as unknown as Q;
  };

  const db: Db = {
    async select(table, filter = {}) {
      const rows: Tables[typeof table][] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await where(client.from(table).select('*'), filter).order('id').range(from, from + PAGE - 1);
        if (error) fail(`select ${table}`, error);
        rows.push(...(data as Tables[typeof table][]));
        if (data!.length < PAGE) return rows;
      }
    },
    async insert(table, values) {
      const { data, error } = await client.from(table).insert(values as object[]).select();
      if (error) fail(`insert ${table}`, error);
      return data as Tables[typeof table][];
    },
    async update(table, filter, patch) {
      const { data, error } = await where(client.from(table).update(patch as object), filter).select();
      if (error) fail(`update ${table}`, error);
      return data as Tables[typeof table][];
    },
    async delete(table, filter) {
      if (Object.keys(filter).length === 0) throw new Error('Refusing to delete without a filter');
      const { error } = await where(client.from(table).delete(), filter);
      if (error) fail(`delete ${table}`, error);
    },
  };

  const files: Files = {
    async signedUploadUrl(path) {
      // upsert lets a retried upload overwrite a half-finished one; the API refuses URLs for saved clips.
      const { data, error } = await bucket.createSignedUploadUrl(path, { upsert: true });
      if (error) fail('sign upload', error);
      return data!.signedUrl;
    },
    async signedUrl(path, seconds) {
      const { data, error } = await bucket.createSignedUrl(path, seconds);
      if (error) fail('sign url', error);
      return data!.signedUrl;
    },
    async read(path) {
      const { data, error } = await bucket.download(path);
      if (error) {
        const { status } = error as { status?: number };
        if (/not.?found/i.test(error.message) || status === 404 || status === 400) return null;
        fail('download', error);
      }
      return new Uint8Array(await data!.arrayBuffer());
    },
    async write(path, bytes) {
      const { error } = await bucket.upload(path, bytes, { contentType: 'audio/wav' });
      if (error) fail('upload', error);
    },
  };

  return { db, files };
}
