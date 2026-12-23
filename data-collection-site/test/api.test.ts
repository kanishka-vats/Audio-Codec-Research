import { describe, expect, test } from 'bun:test';
import { buildAssets } from '../src/server/bundle.ts';
import { signToken } from '../src/server/auth.ts';
import { harness } from './helpers.ts';
import { testApp, testConfig } from './memory-backend.ts';

async function setup() {
  const h = harness();
  const admin = await h.admin();
  expect((await h.request('/api/admin/stimuli/import', admin, {})).status).toBe(200);
  const keys = await h.createKeys(admin, { role: 'speaker', list: 'pilot', order: 'auto', count: 5, label: 'friend' });
  return { ...h, adminCookie: admin, keys };
}

describe('authorization', () => {
  test('admin endpoints refuse anonymous, participant and forged tokens', async () => {
    const { request, join, keys } = await setup();
    const { cookie } = await join(keys[0].key);
    const forged = `adm=${signToken('another-secret-another-secret-xxxxx', 'admin', 'admin')}`;
    const replayed = cookie.replace('pt=', 'adm=');
    for (const attempt of ['', cookie, forged, replayed]) {
      expect((await request('/api/admin/keys', attempt)).status).toBe(401);
      expect((await request('/api/admin/keys', attempt, { role: 'speaker', list: 'pilot' })).status).toBe(401);
    }
  });

  test('a participant only reads and writes their own session and assignment', async () => {
    const { request, join, upload, keys, db, stored } = await setup();
    const a = await join(keys[0].key);
    const b = await join(keys[1].key);
    expect((await upload(a.cookie, 'F10')).status).toBe(200);

    const seenByB = (await request('/api/p/state', b.cookie)).json;
    expect(seenByB.session.id).toBe(b.sessionId);
    expect(seenByB.speaker.recorded).toEqual([]);

    // Naming another session is ignored: the path comes from the cookie alone.
    const signed = await request('/api/p/uploads', b.cookie, { item: 'F10', sessionId: a.sessionId });
    expect(signed.json.url).toContain(b.sessionId);
    expect(signed.json.url).not.toContain(a.sessionId);

    // Items outside the assignment (a test-list item, a path) are refused.
    expect((await request('/api/p/uploads', b.cookie, { item: 'T03a' })).status).toBe(403);
    expect((await request('/api/p/uploads', b.cookie, { item: '../F10' })).status).toBe(403);
    expect(await db.select('recordings', { session_id: b.sessionId })).toEqual([]);
    expect([...stored.keys()].every((p) => p.includes(a.sessionId))).toBe(true);
  });

  test('a login before consent shows the key as active; refused and old ones do not', async () => {
    const { request, keys, adminCookie, db } = await setup();
    const listed = async (id: string) => (await request('/api/admin/keys', adminCookie)).json.find((k: { id: string }) => k.id === id);
    expect(await listed(keys[0].id)).toMatchObject({ activeNow: false, lastActivity: null });

    expect((await request('/api/p/login', '', { key: keys[0].key })).status).toBe(200);
    expect(await listed(keys[0].id)).toMatchObject({ status: 'not started', activeNow: true });
    expect((await listed(keys[1].id)).activeNow).toBe(false);

    await db.update('admin_audit_log', { target: keys[0].id }, { created_at: new Date(Date.now() - 6 * 60_000).toISOString() });
    const later = await listed(keys[0].id);
    expect(later.activeNow).toBe(false);
    expect(later.lastActivity).not.toBeNull();

    await request(`/api/admin/keys/${keys[1].id}`, adminCookie, { revoked: true }, 'PATCH');
    expect((await request('/api/p/login', '', { key: keys[1].key })).status).toBe(403);
    expect(await listed(keys[1].id)).toMatchObject({ activeNow: false, lastActivity: null });
  });

  test('revoked and completed keys cannot be used', async () => {
    const { request, join, upload, keys, adminCookie } = await setup();
    const a = await join(keys[0].key);
    await request(`/api/admin/keys/${keys[0].id}`, adminCookie, { revoked: true }, 'PATCH');
    expect((await request('/api/p/state', a.cookie)).status).toBe(403);
    expect((await upload(a.cookie, 'F10')).status).toBe(403);
    expect((await request('/api/p/login', '', { key: keys[0].key })).status).toBe(403);

    const b = await join(keys[1].key);
    const { sentences } = (await request('/api/p/state', b.cookie)).json.speaker;
    expect((await request('/api/p/complete', b.cookie, {})).status).toBe(409);
    for (const item of ['ROOM_TONE', ...sentences.map((s: { item: string }) => s.item)]) await upload(b.cookie, item);
    const done = await request('/api/p/complete', b.cookie, {});
    expect(done.json.completionCode).toMatch(/^[0-9A-Z]{6}$/);
    expect((await request('/api/p/login', '', { key: keys[1].key })).status).toBe(409);
    expect((await request('/api/p/uploads', b.cookie, { item: 'F10' })).status).toBe(409);
  });

  test('login is rate limited per address', async () => {
    const { app } = harness();
    const attempt = () => app.request('/api/admin/login', {
      method: 'POST', body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    }, { ip: '10.0.0.1' });
    for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
});

describe('speaker session', () => {
  test('keys rotate orders, sentences keep CSV order, clips are measured from the file', async () => {
    const { request, join, upload, keys, db } = await setup();
    expect(keys.map((k) => k.order)).toEqual([1, 2, 3, 4, 1]);
    const a = await join(keys[1].key);
    const state = (await request('/api/p/state', a.cookie)).json;
    expect(state.speaker.sentences.slice(0, 3).map((s: { item: string }) => s.item)).toEqual(['F10', 'N06a', 'F04']);

    await upload(a.cookie, 'N06a', 0.999, 44100);
    const [clip] = await db.select('recordings', { session_id: a.sessionId });
    expect(clip).toMatchObject({
      position: 2, sample_rate: 44100, bit_depth: 16, duration_ms: 2000, status: 'flagged',
      storage_path: `recordings/pilot/${a.sessionId}/02_N06a.wav`,
    });
    expect(clip.flags).toEqual(['clipping', 'not_48k']);

    // A retry after success is not a second clip and gets no new upload URL.
    expect((await upload(a.cookie, 'N06a')).json).toEqual({ saved: true });
    expect((await request('/api/p/state', a.cookie)).json.speaker.recorded).toEqual(['N06a']);
  });

  test('an empty consent form blocks participation', async () => {
    const { app, db } = testApp({ consentPath: 'does-not-exist.md' });
    const [key] = await db.insert('participant_keys', [{ key: 'ABCDEFGHJK', role: 'listener' }]);
    const cookie = `pt=${signToken(testConfig.sessionSecret, 'participant', key.id)}`;
    const response = await app.request('/api/p/consent', {
      method: 'POST', headers: { cookie }, body: JSON.stringify({ version: 'x', answers: { participate: true } }),
    });
    expect(response.status).toBe(503);
    expect(await db.select('sessions')).toEqual([]);
  });

  test('re-importing refuses to change an order that has a session', async () => {
    const { request, join, keys, adminCookie, db } = await setup();
    await join(keys[0].key);
    const [row] = await db.select('stimuli', { list: 'pilot', order_no: 1, position: 1 });
    await db.update('stimuli', { id: row.id }, { word: 'changed' });
    const refused = await request('/api/admin/stimuli/import', adminCookie, {});
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain('(pilot,1)');
  });
});

describe('browser bundle', () => {
  test('contains no server secrets and no MediaRecorder', async () => {
    const assets = await buildAssets();
    const code = (await Promise.all([...assets.values()].map((a) => a.body.text()))).join('\n');
    for (const needle of ['SUPABASE_', 'SESSION_SECRET', 'ADMIN_PASSWORD', 'sb_secret_', 'service_role', 'MediaRecorder']) {
      expect(code).not.toContain(needle);
    }
    for (const value of [process.env.SUPABASE_SECRET_KEY, process.env.SESSION_SECRET, process.env.ADMIN_PASSWORD]) {
      if (value) expect(code.includes(value)).toBe(false);
    }
  });
});
