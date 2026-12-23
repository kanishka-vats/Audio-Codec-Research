import { Hono, type Context } from 'hono';
import { measure, takeFlags } from '../shared/audio-checks.ts';
import { normalizeKey, randomCode, KEY_LENGTH } from '../shared/keys.ts';
import {
  BACKGROUND_FIELDS, CONSENT_ITEMS, LISTENER_CONSENT_ITEMS, ROOM_TONE, processingOn,
  type CaptureSettings, type ParticipantState,
} from '../shared/types.ts';
import { parseWav, samples16 } from '../shared/wav.ts';
import { endSession, rateLimiter, sessionSubject, startSession } from './auth.ts';
import { clientIp, fail, jsonBody, loadConsent, type Deps, type Env } from './context.ts';
import { ConflictError, type KeyRow, type SessionRow } from './db.ts';
import { audit } from './domain.ts';

export async function participantKey(c: Context, deps: Deps): Promise<KeyRow> {
  const id = sessionSubject(c, deps.config.sessionSecret, 'participant');
  if (!id) fail(401, 'Please enter your key');
  const [key] = await deps.db.select('participant_keys', { id });
  if (!key) fail(401, 'Please enter your key');
  if (key.revoked_at) fail(403, 'This key has been revoked');
  return key;
}

/** The caller's own session. Participants never name a session, so they cannot reach another's. */
export async function ownSession(c: Context, deps: Deps): Promise<{ key: KeyRow; session: SessionRow }> {
  const key = await participantKey(c, deps);
  const [session] = await deps.db.select('sessions', { key_id: key.id });
  if (!session) fail(409, 'Consent has not been given yet');
  return { key, session };
}

/** What a speaker key must record, in CSV order. */
export async function assignment(deps: Deps, key: KeyRow) {
  if (key.role !== 'speaker' || !key.list || !key.order_no) fail(403, 'Not a speaker key');
  const rows = await deps.db.select('stimuli', { list: key.list, order_no: key.order_no });
  if (!rows.length) fail(503, 'Sentences have not been imported yet');
  const subset = key.items_subset && new Set(key.items_subset);
  return rows.filter((r) => !subset || subset.has(r.item)).sort((a, b) => a.position - b.position);
}

async function clipTarget(deps: Deps, key: KeyRow, session: SessionRow, item: unknown) {
  if (typeof item !== 'string') fail(400, 'Missing item');
  if (session.completed_at) fail(409, 'This session is already completed');
  const sentences = await assignment(deps, key);
  const position = item === ROOM_TONE ? 0 : sentences.find((s) => s.item === item)?.position;
  if (position === undefined) fail(403, 'That item is not part of your assignment');
  const path = `recordings/${key.list}/${session.id}/${String(position).padStart(2, '0')}_${item}.wav`;
  return { item, position, path };
}

const touch = (deps: Deps, id: string, patch: Partial<SessionRow> = {}) =>
  deps.db.update('sessions', { id }, { last_seen_at: new Date().toISOString(), ...patch });

const optionalNumber = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const optionalBool = (v: unknown) => (typeof v === 'boolean' ? v : null);

function captureSettings(input: unknown): CaptureSettings {
  const raw = (input ?? {}) as Partial<Record<keyof CaptureSettings, unknown>>;
  return {
    // Newer browsers may report a string mode for echoCancellation.
    echoCancellation: typeof raw.echoCancellation === 'string' ? raw.echoCancellation.slice(0, 40) : optionalBool(raw.echoCancellation),
    noiseSuppression: optionalBool(raw.noiseSuppression),
    autoGainControl: optionalBool(raw.autoGainControl),
    trackSampleRate: optionalNumber(raw.trackSampleRate),
    channelCount: optionalNumber(raw.channelCount),
    deviceIdHash: typeof raw.deviceIdHash === 'string' ? raw.deviceIdHash.slice(0, 64) : null,
  };
}

export function participantRoutes(deps: Deps) {
  const { db, files, config } = deps;
  const app = new Hono<Env>();
  const loginAllowed = rateLimiter(20, 60_000);

  app.post('/login', async (c) => {
    if (!loginAllowed(clientIp(c, config.trustProxy))) fail(429, 'Too many attempts. Please wait a minute.');
    const body = await jsonBody(c);
    const value = normalizeKey(String(body.key ?? ''));
    const [key] = value.length === KEY_LENGTH ? await db.select('participant_keys', { key: value }) : [];
    if (!key) fail(401, 'That key was not recognised');
    if (key.revoked_at) fail(403, 'This key has been revoked. Please ask the researcher for a new one.');
    const [session] = await db.select('sessions', { key_id: key.id });
    if (session?.completed_at) fail(409, `This key has already been used. Completion code: ${session.completion_code}`);
    // The only trace of someone who opened their link but has not consented yet.
    await audit(db, 'participant_login', key.id);
    startSession(c, config.sessionSecret, 'participant', key.id);
    return c.json({ role: key.role });
  });

  app.post('/logout', (c) => {
    endSession(c, 'participant');
    return c.json({ ok: true });
  });

  app.get('/state', async (c) => {
    const key = await participantKey(c, deps);
    const [session] = await db.select('sessions', { key_id: key.id });
    const state: ParticipantState = {
      role: key.role,
      consent: await loadConsent(config.consentPath),
      session: session
        ? { id: session.id, backgroundDone: !!session.background, completionCode: session.completed_at ? session.completion_code : null }
        : null,
    };
    if (key.role === 'speaker') {
      const sentences = await assignment(deps, key);
      const recordings = session ? await db.select('recordings', { session_id: session.id }) : [];
      state.speaker = {
        sentences: sentences.map(({ position, item, sentence }) => ({ position, item, sentence })),
        recorded: recordings.map((r) => r.item),
      };
    }
    return c.json(state);
  });

  app.post('/consent', async (c) => {
    const key = await participantKey(c, deps);
    const [existing] = await db.select('sessions', { key_id: key.id });
    if (existing) return c.json({ sessionId: existing.id });
    const body = await jsonBody(c);
    const consent = await loadConsent(config.consentPath);
    if (!consent) fail(503, 'The consent form is not set up yet');
    if (body.version !== consent.version) fail(409, 'The consent form changed. Please reload and read it again.');
    const at = new Date().toISOString();
    const answers: SessionRow['consent']['answers'] = {};
    const given = (body.answers ?? {}) as Record<string, unknown>;
    for (const item of key.role === 'speaker' ? CONSENT_ITEMS : LISTENER_CONSENT_ITEMS) {
      const agreed = given[item.id] === true;
      if (item.required && !agreed) fail(422, 'All required boxes must be ticked');
      answers[item.id] = { agreed, at };
    }
    // A re-record session is the same person, so their background carries over.
    const [parent] = key.parent_key_id ? await db.select('sessions', { key_id: key.parent_key_id }) : [];
    let session: SessionRow;
    try {
      [session] = await db.insert('sessions', [{
        key_id: key.id, role: key.role, consent: { answers, text: consent.text }, consent_version: consent.version,
        background: parent?.background ?? null, user_agent: (c.req.header('user-agent') ?? '').slice(0, 400),
      }]);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      [session] = await db.select('sessions', { key_id: key.id });
    }
    return c.json({ sessionId: session.id });
  });

  app.post('/background', async (c) => {
    const { session } = await ownSession(c, deps);
    if (session.completed_at) fail(409, 'This session is already completed');
    const body = await jsonBody(c);
    const background: Record<string, string> = {};
    for (const field of BACKGROUND_FIELDS) {
      const value = String(body[field.id] ?? '').trim().slice(0, 200);
      if (field.required && !value) fail(422, `Please answer: ${field.label}`);
      if (value && field.options && !field.options.includes(value)) fail(422, `Invalid answer for: ${field.label}`);
      background[field.id] = value;
    }
    await touch(deps, session.id, { background });
    return c.json({ ok: true });
  });

  app.post('/capture', async (c) => {
    const { session } = await ownSession(c, deps);
    if (session.completed_at) fail(409, 'This session is already completed');
    const body = await jsonBody(c);
    const contextRate = optionalNumber(body.contextRate);
    if (!contextRate) fail(400, 'Missing sample rate');
    const captureMethod = body.captureMethod === 'scriptprocessor' ? 'scriptprocessor' : 'audioworklet';
    const record = {
      ...captureSettings(body.settings), contextRate, captureMethod,
      userAgent: (c.req.header('user-agent') ?? '').slice(0, 400), at: new Date().toISOString(),
    } as const;
    await touch(deps, session.id, {
      // Bounded so reloading cannot grow the row forever.
      track_settings: [...session.track_settings, record].slice(-20),
      audio_context_rate: contextRate,
      capture_method: captureMethod,
      user_agent: record.userAgent,
    });
    return c.json({ ok: true });
  });

  app.post('/uploads', async (c) => {
    const { key, session } = await ownSession(c, deps);
    const body = await jsonBody(c);
    const target = await clipTarget(deps, key, session, body.item);
    const [saved] = await db.select('recordings', { session_id: session.id, item: target.item });
    if (saved) return c.json({ saved: true });
    return c.json({ saved: false, url: await files.signedUploadUrl(target.path) });
  });

  app.post('/recordings', async (c) => {
    const { key, session } = await ownSession(c, deps);
    const body = await jsonBody(c);
    const target = await clipTarget(deps, key, session, body.item);
    const takeCount = Number(body.takeCount);
    if (!Number.isInteger(takeCount) || takeCount < 1 || takeCount > 1000) fail(400, 'Bad take count');
    const bytes = await files.read(target.path);
    if (!bytes) fail(409, 'The audio has not been uploaded');
    // Everything measurable comes from the stored file itself, not from the client.
    let wav, samples;
    try {
      wav = parseWav(bytes);
      samples = samples16(wav);
    } catch (error) {
      fail(422, (error as Error).message);
    }
    const metrics = measure(samples, wav.sampleRate);
    const quality: string[] = takeFlags(metrics, target.item === ROOM_TONE);
    const settings = captureSettings(body.capture);
    if (processingOn(settings)) quality.push('processing_on');
    const info: string[] = [];
    if (wav.sampleRate !== 48000) info.push('not_48k');
    // The browser converts between the microphone rate and the context rate behind our back.
    if (settings.trackSampleRate && settings.trackSampleRate !== wav.sampleRate) info.push('resampled');
    try {
      await db.insert('recordings', [{
        session_id: session.id, item: target.item, position: target.position, take_count: takeCount,
        storage_path: target.path, sample_rate: wav.sampleRate, bit_depth: wav.bitDepth,
        duration_ms: metrics.durationMs, peak_dbfs: metrics.peakDbfs, rms_dbfs: metrics.rmsDbfs,
        flags: [...quality, ...info], status: quality.length ? 'flagged' : 'pending',
      }]);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
    await touch(deps, session.id);
    return c.json({ ok: true });
  });

  app.post('/complete', async (c) => {
    const { key, session } = await ownSession(c, deps);
    if (session.completed_at) return c.json({ completionCode: session.completion_code });
    if (key.role !== 'speaker') fail(403, 'Not a speaker key');
    const required = [ROOM_TONE, ...(await assignment(deps, key)).map((s) => s.item)];
    const done = new Set((await db.select('recordings', { session_id: session.id })).map((r) => r.item));
    const missing = required.filter((item) => !done.has(item));
    if (missing.length) fail(409, `${missing.length} clips are still missing`);
    const completionCode = randomCode(6);
    await touch(deps, session.id, { completed_at: new Date().toISOString(), completion_code: completionCode });
    return c.json({ completionCode });
  });

  return app;
}
