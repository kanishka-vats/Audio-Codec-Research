import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

export const SESSION_SECONDS = 12 * 60 * 60;

export function safeEqual(a: string, b: string): boolean {
  // Hashing first gives equal-length inputs without leaking the length.
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');

/** `kind` is signed, so a participant token can never be replayed as an admin one. */
export type Kind = 'admin' | 'participant';

export function signToken(secret: string, kind: Kind, subject: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ k: kind, s: subject, e: now + SESSION_SECONDS * 1000 })).toString('base64url');
  return `${body}.${hmac(secret, body)}`;
}

export function verifyToken(secret: string, kind: Kind, token: string, now = Date.now()): string | null {
  const [body, mac] = token.split('.');
  if (!body || !mac || !safeEqual(mac, hmac(secret, body))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  return data.k === kind && data.e > now ? data.s : null;
}

const cookieName = (kind: Kind) => (kind === 'admin' ? 'adm' : 'pt');

export function startSession(c: Context, secret: string, kind: Kind, subject: string) {
  setCookie(c, cookieName(kind), signToken(secret, kind, subject), {
    httpOnly: true, secure: true, sameSite: 'Strict', path: '/', maxAge: SESSION_SECONDS,
  });
}

export function endSession(c: Context, kind: Kind) {
  deleteCookie(c, cookieName(kind), { path: '/', secure: true });
}

export function sessionSubject(c: Context, secret: string, kind: Kind): string | null {
  const token = getCookie(c, cookieName(kind));
  return token ? verifyToken(secret, kind, token) : null;
}

/** Fixed window, in memory: enough for one server process. */
export function rateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (who: string, now = Date.now()): boolean => {
    let entry = hits.get(who);
    if (!entry || entry.reset <= now) {
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      hits.set(who, (entry = { count: 0, reset: now + windowMs }));
    }
    return ++entry.count <= max;
  };
}
