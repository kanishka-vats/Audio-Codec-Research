import { createHash } from 'node:crypto';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ConsentInfo } from '../shared/types.ts';
import type { Db, Files } from './db.ts';

export interface Config {
  adminUsername: string;
  adminPassword: string;
  sessionSecret: string;
  publicBaseUrl: string;
  trustProxy: boolean;
  consentPath: string;
  stimuliPath: string;
}

export interface Deps {
  db: Db;
  files: Files;
  config: Config;
}

export type Env = { Bindings: { ip?: string } };

export function fail(status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

export function clientIp(c: Context<Env>, trustProxy: boolean): string {
  // The last entry is the one our own proxy appended; earlier ones are client-controlled.
  const forwarded = trustProxy ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined;
  return forwarded || c.env?.ip || 'unknown';
}

export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Expected a JSON object');
  return body as Record<string, unknown>;
}

/** Read on every use so editing the file needs no restart. An empty or missing form blocks consent. */
export async function loadConsent(path: string): Promise<ConsentInfo | null> {
  const file = Bun.file(path);
  const text = (await file.exists()) ? (await file.text()).trim() : '';
  if (!text) return null;
  return { text, version: createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12) };
}
