import { Hono, type Context } from 'hono';
import { LISTS, ROOM_TONE, processingOn, type AdminSession, type AdminSessionDetail, type ClipStatus, type Overview } from '../shared/types.ts';
import { fail, jsonBody, type Deps, type Env } from './context.ts';
import type { KeyRow, RecordingRow, SessionRow } from './db.ts';
import { audit, sessionFlags } from './domain.ts';
import { clipsCsv, sessionsCsv, zipStream } from './export.ts';

const SIGNED_SECONDS = 300;
const STATUSES: ClipStatus[] = ['ok', 'flagged', 'rejected', 'pending'];

function summary(session: SessionRow, key: KeyRow, recordings: RecordingRow[]): AdminSession {
  return {
    id: session.id, keyId: key.id, role: session.role, label: key.label, list: key.list, order: key.order_no,
    blockId: key.block_id, startedAt: session.started_at, completedAt: session.completed_at,
    sampleRate: session.audio_context_rate, flags: sessionFlags(session, recordings),
    flaggedClips: recordings.filter((r) => r.status === 'flagged').length,
  };
}

function download(c: Context, name: string, type: string, body: string | ReadableStream) {
  return c.body(body, 200, { 'content-type': type, 'content-disposition': `attachment; filename="${name}"` });
}

/** Mounted under /api/admin, behind the admin check. */
export function adminDataRoutes({ db, files }: Deps) {
  const app = new Hono<Env>();

  app.get('/sessions', async (c) => {
    const [sessions, keys, recordings] = await Promise.all([db.select('sessions'), db.select('participant_keys'), db.select('recordings')]);
    const keyById = new Map(keys.map((k) => [k.id, k]));
    const bySession = Map.groupBy(recordings, (r) => r.session_id);
    return c.json(
      sessions.sort((a, b) => b.started_at.localeCompare(a.started_at))
        .map((s) => summary(s, keyById.get(s.key_id)!, bySession.get(s.id) ?? [])),
    );
  });

  app.get('/sessions/:id', async (c) => {
    const [session] = await db.select('sessions', { id: c.req.param('id') });
    if (!session) fail(404, 'No such session');
    const [[key], recordings] = await Promise.all([
      db.select('participant_keys', { id: session.key_id }),
      db.select('recordings', { session_id: session.id }),
    ]);
    const stimuli = key.list ? await db.select('stimuli', { list: key.list, order_no: key.order_no! }) : [];
    const sentence = new Map(stimuli.map((s) => [s.item, s.sentence]));
    const clips = await Promise.all(
      recordings.sort((a, b) => a.position - b.position).map(async (r) => ({
        id: r.id, item: r.item, position: r.position, sentence: r.item === ROOM_TONE ? '(room tone)' : (sentence.get(r.item) ?? ''),
        url: await files.signedUrl(r.storage_path, SIGNED_SECONDS), sampleRate: r.sample_rate, durationMs: r.duration_ms,
        peakDbfs: r.peak_dbfs, takeCount: r.take_count, flags: r.flags, status: r.status, note: r.admin_note,
      })),
    );
    return c.json({
      ...summary(session, key, recordings), consent: session.consent.answers, consentVersion: session.consent_version,
      background: session.background, clips,
    } satisfies AdminSessionDetail);
  });

  app.patch('/recordings/:id', async (c) => {
    const id = c.req.param('id');
    const body = await jsonBody(c);
    const patch: Partial<RecordingRow> = {};
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status as ClipStatus)) fail(400, 'Unknown status');
      patch.status = body.status as ClipStatus;
    }
    if (typeof body.note === 'string') patch.admin_note = body.note.slice(0, 2000);
    if (!Object.keys(patch).length) fail(400, 'Nothing to change');
    if (!(await db.update('recordings', { id }, patch)).length) fail(404, 'No such clip');
    await audit(db, 'review_clip', id, patch);
    return c.json({ ok: true });
  });

  app.get('/overview', async (c) => {
    const [keys, sessions, recordings] = await Promise.all([db.select('participant_keys'), db.select('sessions'), db.select('recordings')]);
    const keyById = new Map(keys.map((k) => [k.id, k]));
    const completed = LISTS.map((list) => ({ list, orders: [0, 0, 0, 0] }));
    for (const s of sessions) {
      const key = keyById.get(s.key_id)!;
      // Re-record sessions are the same speaker again.
      if (s.completed_at && key.role === 'speaker' && !key.parent_key_id)
        completed.find((row) => row.list === key.list)!.orders[key.order_no! - 1]++;
    }
    return c.json({
      completed,
      clips: recordings.length,
      flagged: recordings.filter((r) => r.status === 'flagged').length,
      rejected: recordings.filter((r) => r.status === 'rejected').length,
      sessionsBelow48k: sessions.filter((s) => s.track_settings.some((t) => t.contextRate < 48000)).length,
      sessionsProcessingOn: sessions.filter((s) => s.track_settings.some(processingOn)).length,
    } satisfies Overview);
  });

  app.get('/export/clips.csv', async (c) => download(c, 'clips.csv', 'text/csv; charset=utf-8', await clipsCsv(db)));
  app.get('/export/sessions.csv', async (c) => download(c, 'sessions.csv', 'text/csv; charset=utf-8', await sessionsCsv(db)));

  app.get('/export/audio.zip', async (c) => {
    const only = c.req.query('session');
    const sessions = await db.select('sessions', only ? { id: only } : { role: 'speaker' });
    const ids = new Set(sessions.filter((s) => only || s.completed_at).map((s) => s.id));
    const paths = (await db.select('recordings')).filter((r) => ids.has(r.session_id)).map((r) => r.storage_path).sort();
    if (!paths.length) fail(404, only ? 'This session has no clips' : 'No completed sessions yet');
    await audit(db, 'export_audio', only ?? 'all completed', { clips: paths.length });
    const name = only ? `session-${only.slice(0, 8)}.zip` : 'recordings.zip';
    return download(c, name, 'application/zip', zipStream(files, paths, await clipsCsv(db, ids)));
  });

  return app;
}
