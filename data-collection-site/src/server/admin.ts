import { Hono } from 'hono';
import { formatKey, generateKey, nextOrder } from '../shared/keys.ts';
import { parseStimuli, type Stimulus } from '../shared/stimuli.ts';
import { LISTS, ROOM_TONE, type AdminKey, type ListName } from '../shared/types.ts';
import { endSession, rateLimiter, safeEqual, sessionSubject, startSession } from './auth.ts';
import { clientIp, fail, jsonBody, loadConsent, type Deps, type Env } from './context.ts';
import { adminDataRoutes } from './admin-data.ts';
import type { KeyRow } from './db.ts';
import { audit, keyStatus, rootKeyId, sessionFlags } from './domain.ts';
import { adminListeningRoutes } from './listening.ts';

/** A session is under 5 minutes, so anything seen within that window may still be going on. */
const ACTIVE_MS = 5 * 60_000;

async function listKeys({ db, config }: Deps): Promise<AdminKey[]> {
  const [keys, sessions, recordings, stimuli, trials, responses, logins] = await Promise.all([
    db.select('participant_keys'), db.select('sessions'), db.select('recordings'),
    db.select('stimuli'), db.select('listening_trials'), db.select('listening_responses'),
    db.select('admin_audit_log', { action: 'participant_login' }),
  ]);
  const lastLogin = new Map<string, number>();
  for (const l of logins) lastLogin.set(l.target, Math.max(Date.parse(l.created_at), lastLogin.get(l.target) ?? 0));
  const activeSince = Date.now() - ACTIVE_MS;
  const sessionByKey = new Map(sessions.map((s) => [s.key_id, s]));
  const recordingsBySession = Map.groupBy(recordings, (r) => r.session_id);
  const practice = new Set(trials.filter((t) => t.is_practice).map((t) => t.id));
  return keys
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.label.localeCompare(b.label))
    .map((key) => {
      const session = sessionByKey.get(key.id);
      const clips = (session && recordingsBySession.get(session.id)) || [];
      const speaker = key.role === 'speaker';
      const total = speaker
        ? (key.items_subset?.length ?? stimuli.filter((s) => s.list === key.list && s.order_no === key.order_no).length)
        : trials.filter((t) => t.block_id === key.block_id && !t.is_practice).length;
      const done = speaker
        ? clips.filter((r) => r.item !== ROOM_TONE).length
        : responses.filter((r) => r.session_id === session?.id && !practice.has(r.trial_id)).length;
      const status = keyStatus(key, session);
      const seen = Math.max(lastLogin.get(key.id) ?? 0, session ? Date.parse(session.last_seen_at) : 0);
      return {
        id: key.id, key: formatKey(key.key), link: `${config.publicBaseUrl}/k#${formatKey(key.key)}`,
        role: key.role, label: key.label, list: key.list, order: key.order_no, blockId: key.block_id,
        parentKeyId: key.parent_key_id, items: key.items_subset, notes: key.notes,
        status, done, total,
        lastActivity: seen ? new Date(seen).toISOString() : null,
        activeNow: seen > activeSince && status !== 'completed' && status !== 'revoked',
        flags: session ? sessionFlags(session, clips) : [],
        sessionId: session?.id ?? null,
      };
    });
}

/** A listener must never be given a block containing their own voice. */
async function checkListenerAssignment({ db }: Deps, blockId: string, selfKeyId: string | null) {
  const trials = await db.select('listening_trials', { block_id: blockId });
  if (!trials.length) fail(422, `Listening block "${blockId}" has not been imported`);
  if (!selfKeyId) return;
  const [self] = await db.select('participant_keys', { id: selfKeyId });
  if (!self || self.role !== 'speaker') fail(422, 'Unknown speaker for self-exclusion');
  const own = trials.filter((t) => t.source_speaker_key_id === rootKeyId(self));
  if (own.length) fail(409, `Block "${blockId}" contains ${own.length} recordings of that speaker`);
}

const signature = (rows: Stimulus[]) =>
  JSON.stringify(
    [...rows].sort((a, b) => a.position - b.position)
      .map((r) => [r.position, r.item, r.type, r.class, r.place, r.word, r.sentence]),
  );

async function importStimuli({ db, config }: Deps) {
  const file = Bun.file(config.stimuliPath);
  if (!(await file.exists())) fail(404, `Stimulus file not found: ${config.stimuliPath}`);
  let rows: Stimulus[];
  try {
    rows = parseStimuli(await file.text());
  } catch (error) {
    fail(422, (error as Error).message);
  }
  const [existing, keys, sessions] = await Promise.all([
    db.select('stimuli'), db.select('participant_keys'), db.select('sessions'),
  ]);
  const started = new Set(sessions.map((s) => s.key_id));
  const locked = new Set(keys.filter((k) => started.has(k.id)).map((k) => `${k.list},${k.order_no}`));
  const before = Map.groupBy(existing, (r) => `${r.list},${r.order_no}`);
  const changed = [...Map.groupBy(rows, (r) => `${r.list},${r.order_no}`)]
    .filter(([name, group]) => signature(group) !== signature(before.get(name) ?? []));
  const refused = changed.filter(([name]) => locked.has(name)).map(([name]) => `(${name})`);
  if (refused.length)
    fail(409, `Nothing was imported. The file differs for reading orders that already have sessions: ${refused.join(' ')}. Restore those rows, or use a new study database.`);
  for (const [, group] of changed) {
    await db.delete('stimuli', { list: group[0].list, order_no: group[0].order_no });
    await db.insert('stimuli', group);
  }
  return { changed: changed.map(([name]) => name), rows: rows.length };
}

export function adminRoutes(deps: Deps) {
  const { db, config } = deps;
  const app = new Hono<Env>();
  const loginAllowed = rateLimiter(5, 60_000);

  app.post('/login', async (c) => {
    if (!loginAllowed(clientIp(c, config.trustProxy))) fail(429, 'Too many login attempts. Wait a minute.');
    const body = await jsonBody(c);
    const userOk = safeEqual(String(body.username ?? ''), config.adminUsername);
    const passwordOk = safeEqual(String(body.password ?? ''), config.adminPassword);
    if (!userOk || !passwordOk) fail(401, 'Wrong username or password');
    startSession(c, config.sessionSecret, 'admin', config.adminUsername);
    return c.json({ ok: true });
  });

  app.use('*', async (c, next) => {
    if (sessionSubject(c, config.sessionSecret, 'admin') !== config.adminUsername) fail(401, 'Admin login required');
    await next();
  });

  app.post('/logout', (c) => {
    endSession(c, 'admin');
    return c.json({ ok: true });
  });

  app.get('/me', async (c) => c.json({ consentReady: !!(await loadConsent(config.consentPath)) }));

  app.get('/keys', async (c) => c.json(await listKeys(deps)));

  app.post('/keys', async (c) => {
    const body = await jsonBody(c);
    const role = body.role === 'listener' ? 'listener' : body.role === 'speaker' ? 'speaker' : fail(400, 'Choose a role');
    const count = Number(body.count ?? 1);
    if (!Number.isInteger(count) || count < 1 || count > 100) fail(400, 'Count must be 1-100');
    const label = String(body.label ?? '').trim().slice(0, 100);
    const base: Partial<KeyRow> = { role, notes: String(body.notes ?? '').slice(0, 2000) };
    const orders: number[] = [];
    let fixedOrder: number | null = null;
    if (role === 'speaker') {
      const list = body.list as ListName;
      if (!LISTS.includes(list)) fail(400, 'Choose a list');
      base.list = list;
      if (body.order && body.order !== 'auto') {
        fixedOrder = Number(body.order);
        if (![1, 2, 3, 4].includes(fixedOrder)) fail(400, 'Order must be 1-4');
      }
      const existing = await db.select('participant_keys', { role: 'speaker', list });
      orders.push(...existing.filter((k) => !k.revoked_at && !k.parent_key_id).map((k) => k.order_no!));
    } else {
      base.block_id = String(body.blockId ?? '');
      base.self_speaker_key_id = body.selfSpeakerKeyId ? String(body.selfSpeakerKeyId) : null;
      await checkListenerAssignment(deps, base.block_id, base.self_speaker_key_id);
    }
    const rows = Array.from({ length: count }, (_, i): Partial<KeyRow> => {
      let order: number | null = null;
      if (role === 'speaker') {
        order = fixedOrder ?? nextOrder(orders);
        orders.push(order);
      }
      return { ...base, order_no: order, key: generateKey(), label: count > 1 && label ? `${label} ${i + 1}` : label };
    });
    const created = await db.insert('participant_keys', rows);
    await audit(db, 'create_keys', role, { ids: created.map((k) => k.id) });
    return c.json({ ids: created.map((k) => k.id) });
  });

  app.patch('/keys/:id', async (c) => {
    const id = c.req.param('id');
    const body = await jsonBody(c);
    const patch: Partial<KeyRow> = {};
    if (typeof body.label === 'string') patch.label = body.label.trim().slice(0, 100);
    if (typeof body.notes === 'string') patch.notes = body.notes.slice(0, 2000);
    if (typeof body.revoked === 'boolean') patch.revoked_at = body.revoked ? new Date().toISOString() : null;
    if (!Object.keys(patch).length) fail(400, 'Nothing to change');
    const updated = await db.update('participant_keys', { id }, patch);
    if (!updated.length) fail(404, 'No such key');
    await audit(db, 'update_key', id, patch);
    return c.json({ ok: true });
  });

  app.post('/keys/:id/rerecord', async (c) => {
    const [source] = await db.select('participant_keys', { id: c.req.param('id') });
    if (!source || source.role !== 'speaker') fail(404, 'No such speaker key');
    const [root] = await db.select('participant_keys', { id: rootKeyId(source) });
    const body = await jsonBody(c);
    const items = [...new Set(Array.isArray(body.items) ? body.items.map(String) : [])].filter((i) => i !== ROOM_TONE);
    const known = new Set((await db.select('stimuli', { list: root.list!, order_no: root.order_no! })).map((s) => s.item));
    if (!items.length || items.some((i) => !known.has(i))) fail(422, 'Choose items from this speaker’s reading order');
    const [created] = await db.insert('participant_keys', [{
      role: 'speaker', key: generateKey(), label: `${root.label} (re-record)`.trim(), list: root.list,
      order_no: root.order_no, parent_key_id: root.id, items_subset: items,
    }]);
    await audit(db, 'create_rerecord_key', created.id, { parent: root.id, items });
    return c.json({ id: created.id, key: formatKey(created.key), link: `${config.publicBaseUrl}/k#${formatKey(created.key)}` });
  });

  app.get('/stimuli', async (c) => {
    const rows = await db.select('stimuli');
    rows.sort((a, b) => a.list.localeCompare(b.list) || a.order_no - b.order_no || a.position - b.position);
    return c.json(rows);
  });

  app.post('/stimuli/import', async (c) => {
    const result = await importStimuli(deps);
    await audit(db, 'import_stimuli', config.stimuliPath, result);
    return c.json(result);
  });

  app.route('/', adminDataRoutes(deps));
  app.route('/', adminListeningRoutes(deps));
  return app;
}
