import { expect } from 'bun:test';
import { encodeWav } from '../src/shared/wav.ts';
import { testApp } from './memory-backend.ts';

export function harness() {
  const { app, db, files, stored } = testApp();

  const request = async (path: string, cookie = '', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const isForm = body instanceof FormData;
    const response = await app.request(path, {
      method,
      headers: { cookie, ...(body === undefined || isForm ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    }, { ip: crypto.randomUUID() });
    const text = await response.text();
    const json = response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null;
    return { status: response.status, json, text, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' };
  };

  async function admin() {
    const login = await request('/api/admin/login', '', { username: 'admin', password: 'test-password' });
    expect(login.status).toBe(200);
    return login.cookie;
  }

  /** Creates keys and returns them as the admin sees them, in creation order. */
  async function createKeys(cookie: string, body: Record<string, unknown>) {
    const created = await request('/api/admin/keys', cookie, body);
    expect(created.json.error).toBeUndefined();
    const all = (await request('/api/admin/keys', cookie)).json;
    return (created.json.ids as string[]).map((id) => all.find((k: { id: string }) => k.id === id));
  }

  /** Logs in with a key and gives consent. */
  async function join(key: string) {
    const login = await request('/api/p/login', '', { key });
    expect(login.status).toBe(200);
    const cookie = login.cookie;
    const state = (await request('/api/p/state', cookie)).json;
    const consent = await request('/api/p/consent', cookie, {
      version: state.consent.version,
      answers: { record: true, train: true, listen: true, release: false, participate: true },
    });
    expect(consent.status).toBe(200);
    return { cookie, sessionId: consent.json.sessionId as string };
  }

  /** Uploads and confirms one clip the way the browser queue does. */
  async function upload(cookie: string, item: string, amplitude = 0.3, rate = 48000) {
    const signed = await request('/api/p/uploads', cookie, { item });
    if (signed.status !== 200 || signed.json.saved) return signed;
    const path = new URL(signed.json.url).pathname.slice('/mem/'.length);
    const samples = Float32Array.from({ length: rate * 2 }, (_, i) => amplitude * Math.sin((2 * Math.PI * 220 * i) / rate));
    stored.set(path, new Uint8Array(encodeWav(samples, rate)));
    return request('/api/p/recordings', cookie, {
      item, takeCount: 1,
      capture: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, trackSampleRate: rate, channelCount: 1 },
    });
  }

  return { app, db, files, stored, request, admin, createKeys, join, upload };
}
