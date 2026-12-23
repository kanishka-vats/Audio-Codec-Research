import { Hono } from 'hono';
import { parseCsvTable, toCsv } from '../shared/csv.ts';
import { randomCode } from '../shared/keys.ts';
import { MAX_PLAYS, type ListeningBlock, type ListeningStep, type WordClass } from '../shared/types.ts';
import { canonicalWav, parseWav } from '../shared/wav.ts';
import { hmac } from './auth.ts';
import { fail, jsonBody, type Deps, type Env } from './context.ts';
import { ConflictError, type KeyRow, type SessionRow, type TrialRow } from './db.ts';
import { audit, rootKeyId } from './domain.ts';
import { ownSession } from './participant.ts';

const COLUMNS = [
  'block_id', 'trial_no', 'audio_file', 'option_plain', 'option_aspirated', 'correct_class',
  'is_practice', 'is_catch', 'condition', 'source_speaker_key_id', 'source_item',
] as const;
const PRACTICE_TRIALS = 3;

type ManifestRow = Omit<TrialRow, 'id' | 'audio_path'> & { audio_file: string };

/** Practice first, then the block's trials, each group by trial number. */
const inOrder = (trials: TrialRow[]) =>
  trials.sort((a, b) => Number(b.is_practice) - Number(a.is_practice) || a.trial_no - b.trial_no);

function parseManifest(text: string, keys: Map<string, KeyRow>, audioNames: Set<string>): ManifestRow[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const rows = parseCsvTable(text, COLUMNS).map((r, i): ManifestRow => {
    const at = `row ${i + 1}`;
    const flag = (name: 'is_practice' | 'is_catch') => {
      const value = r[name].trim().toLowerCase();
      if (!['true', 'false', '1', '0'].includes(value)) errors.push(`${at}: ${name} must be true or false`);
      return value === 'true' || value === '1';
    };
    const trialNo = Number(r.trial_no);
    if (!/^[\w-]{1,40}$/.test(r.block_id)) errors.push(`${at}: block_id must be letters, digits, - or _`);
    if (!Number.isInteger(trialNo) || trialNo < 0) errors.push(`${at}: bad trial_no`);
    if (seen.has(`${r.block_id}|${trialNo}`)) errors.push(`${at}: trial_no ${trialNo} repeats in block ${r.block_id}`);
    seen.add(`${r.block_id}|${trialNo}`);
    if (!audioNames.has(r.audio_file)) errors.push(`${at}: audio file "${r.audio_file}" was not uploaded`);
    if (!r.option_plain || !r.option_aspirated || r.option_plain === r.option_aspirated) errors.push(`${at}: need two different words`);
    if (r.correct_class !== 'plain' && r.correct_class !== 'aspirated') errors.push(`${at}: correct_class must be plain or aspirated`);
    if (!r.condition) errors.push(`${at}: condition is empty`);
    const source = r.source_speaker_key_id && keys.get(r.source_speaker_key_id);
    if (r.source_speaker_key_id && (!source || source.role !== 'speaker')) errors.push(`${at}: unknown source_speaker_key_id`);
    return {
      block_id: r.block_id, trial_no: trialNo, audio_file: r.audio_file, option_plain: r.option_plain,
      option_aspirated: r.option_aspirated, correct_class: r.correct_class as WordClass, is_practice: flag('is_practice'),
      is_catch: flag('is_catch'), condition: r.condition, source_speaker_key_id: source ? rootKeyId(source) : null,
      source_item: r.source_item,
    };
  });
  if (!rows.length) errors.push('The manifest has no trials');
  for (const [block, trials] of Map.groupBy(rows, (r) => r.block_id)) {
    const practice = trials.filter((t) => t.is_practice).length;
    if (practice !== PRACTICE_TRIALS) errors.push(`block ${block}: ${practice} practice trials, expected ${PRACTICE_TRIALS}`);
    if (trials.length === practice) errors.push(`block ${block}: no test trials`);
  }
  if (errors.length) fail(422, `Manifest rejected:\n${errors.slice(0, 30).join('\n')}`);
  return rows;
}

/** Mounted under /api/admin, behind the admin check. */
export function adminListeningRoutes({ db, files }: Deps) {
  const app = new Hono<Env>();

  // One file per request keeps each under the request size limit of serverless hosts.
  app.post('/listening/audio', async (c) => {
    const file = (await c.req.formData()).get('file');
    if (!(file instanceof File)) fail(400, 'Missing audio file');
    let audio: Uint8Array;
    try {
      // Keep the samples, drop metadata chunks that could name the codec.
      audio = canonicalWav(parseWav(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      fail(422, `${file.name}: ${(error as Error).message}`);
    }
    // Random names: nothing about the storage path depends on the content.
    const path = `listening/${crypto.randomUUID()}.wav`;
    await files.write(path, audio);
    return c.json({ path });
  });

  app.post('/listening/import', async (c) => {
    const body = await jsonBody(c);
    if (typeof body.manifest !== 'string') fail(400, 'Choose a manifest CSV');
    const uploads = new Map(Object.entries((body.audio ?? {}) as Record<string, unknown>));
    const keys = await db.select('participant_keys');
    const rows = parseManifest(body.manifest, new Map(keys.map((k) => [k.id, k])), new Set(uploads.keys()));
    const blocks = [...new Set(rows.map((r) => r.block_id))];

    const listeners = keys.filter((k) => k.role === 'listener' && blocks.includes(k.block_id!));
    const started = await db.select('sessions', { key_id: listeners.map((k) => k.id) });
    if (started.length) fail(409, 'Nothing was imported: listeners have already started one of these blocks. Use new block ids.');
    for (const key of listeners) {
      if (rows.some((r) => r.block_id === key.block_id && r.source_speaker_key_id === key.self_speaker_key_id && key.self_speaker_key_id))
        fail(409, `Nothing was imported: block ${key.block_id} would contain the voice of its listener "${key.label}".`);
    }

    const paths = new Map<string, string>();
    const formats = new Set<string>();
    for (const name of new Set(rows.map((r) => r.audio_file))) {
      const path = uploads.get(name);
      const stored = typeof path === 'string' && /^listening\/[0-9a-f-]{36}\.wav$/.test(path) ? await files.read(path) : null;
      if (!stored) fail(422, `${name}: the audio has not been uploaded`);
      const wav = parseWav(stored);
      formats.add(`${wav.sampleRate} Hz ${wav.bitDepth}-bit ${wav.channels} ch`);
      paths.set(name, path as string);
    }
    await db.delete('listening_trials', { block_id: blocks });
    await db.insert('listening_trials', rows.map(({ audio_file, ...r }) => ({ ...r, audio_path: paths.get(audio_file)! })));
    await audit(db, 'import_listening', blocks.join(','), { trials: rows.length });
    const warnings = formats.size > 1
      ? [`Audio files differ in format (${[...formats].join('; ')}). This could give the condition away; consider converting them all to one format.`]
      : [];
    return c.json({ blocks, trials: rows.length, warnings });
  });

  app.get('/listening/blocks', async (c) => {
    const [trials, keys] = await Promise.all([db.select('listening_trials'), db.select('participant_keys', { role: 'listener' })]);
    return c.json(
      [...Map.groupBy(trials, (t) => t.block_id)].sort(([a], [b]) => a.localeCompare(b)).map(([blockId, list]): ListeningBlock => ({
        blockId,
        practice: list.filter((t) => t.is_practice).length,
        trials: list.filter((t) => !t.is_practice).length,
        catches: list.filter((t) => t.is_catch).length,
        listeners: keys.filter((k) => k.block_id === blockId && !k.revoked_at).length,
      })),
    );
  });

  app.get('/export/responses.csv', async (c) => {
    const [responses, trials, sessions, keys] = await Promise.all([
      db.select('listening_responses'), db.select('listening_trials'), db.select('sessions'), db.select('participant_keys'),
    ]);
    const trialById = new Map(trials.map((t) => [t.id, t]));
    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const keyById = new Map(keys.map((k) => [k.id, k]));
    const rows = responses.sort((a, b) => a.session_id.localeCompare(b.session_id) || a.answered_at.localeCompare(b.answered_at)).map((r) => {
      const session = sessionById.get(r.session_id)!;
      const key = keyById.get(session.key_id)!;
      return { ...trialById.get(r.trial_id)!, ...r, listener_key_id: key.id, listener_label: key.label, session_completed: !!session.completed_at };
    });
    const columns = [
      'session_id', 'listener_key_id', 'listener_label', 'session_completed', 'block_id', 'trial_no', 'trial_id', 'is_practice', 'is_catch',
      'condition', 'source_speaker_key_id', 'source_item', 'option_plain', 'option_aspirated', 'correct_class', 'chosen_class', 'is_correct',
      'rt_ms', 'n_plays', 'left_option', 'answered_at',
    ];
    return c.body(toCsv(columns, rows), 200, {
      'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="responses.csv"',
    });
  });

  return app;
}

export function listenerRoutes(deps: Deps) {
  const { db, files, config } = deps;
  const app = new Hono<Env>();

  async function progress(c: Parameters<typeof ownSession>[0]) {
    const { key, session } = await ownSession(c, deps);
    if (key.role !== 'listener') fail(403, 'Not a listener key');
    if (!session.background) fail(409, 'Please answer the questions first');
    const [trials, responses] = await Promise.all([
      db.select('listening_trials', { block_id: key.block_id! }),
      db.select('listening_responses', { session_id: session.id }),
    ]);
    const answered = new Set(responses.map((r) => r.trial_id));
    return { session, trials: inOrder(trials), current: trials.find((t) => !answered.has(t.id)) };
  }

  /** Stable per listener and trial, so a reload cannot reshuffle the buttons. */
  const plainOnLeft = (session: SessionRow, trial: TrialRow) =>
    Buffer.from(hmac(config.sessionSecret, `${session.id}:${trial.id}`), 'base64url')[0] % 2 === 0;

  async function complete(session: SessionRow) {
    const completionCode = session.completion_code ?? randomCode(6);
    if (!session.completed_at)
      await db.update('sessions', { id: session.id }, { completed_at: new Date().toISOString(), completion_code: completionCode });
    return completionCode;
  }

  app.get('/trial', async (c) => {
    const { session, trials, current } = await progress(c);
    if (!current) return c.json({ done: true, completionCode: await complete(session) } satisfies ListeningStep);
    const group = trials.filter((t) => t.is_practice === current.is_practice);
    const plainLeft = plainOnLeft(session, current);
    // Only these fields may reach the listener: no condition, correct answer or source.
    return c.json({
      done: false,
      trialId: current.id,
      practice: current.is_practice,
      number: group.indexOf(current) + 1,
      total: group.length,
      left: plainLeft ? current.option_plain : current.option_aspirated,
      right: plainLeft ? current.option_aspirated : current.option_plain,
      audioUrl: await files.signedUrl(current.audio_path, 300),
    } satisfies ListeningStep);
  });

  app.post('/answer', async (c) => {
    const { session, current } = await progress(c);
    const body = await jsonBody(c);
    // Only the current trial can be answered: no going back, no skipping.
    if (!current || body.trialId !== current.id) fail(409, 'That trial has already been answered');
    if (body.choice !== 'left' && body.choice !== 'right') fail(400, 'Choose a word');
    const nPlays = Number(body.nPlays);
    const rtMs = Math.round(Number(body.rtMs));
    if (!Number.isInteger(nPlays) || nPlays < 1 || nPlays > MAX_PLAYS) fail(400, 'Bad play count');
    if (!Number.isFinite(rtMs) || rtMs < 0) fail(400, 'Bad reaction time');
    const left: WordClass = plainOnLeft(session, current) ? 'plain' : 'aspirated';
    const chosen: WordClass = body.choice === 'left' ? left : left === 'plain' ? 'aspirated' : 'plain';
    const correct = chosen === current.correct_class;
    try {
      await db.insert('listening_responses', [{
        session_id: session.id, trial_id: current.id, chosen_class: chosen, is_correct: correct,
        rt_ms: Math.min(rtMs, 2_147_483_647), n_plays: nPlays, left_option: left,
      }]);
    } catch (error) {
      if (error instanceof ConflictError) fail(409, 'That trial has already been answered');
      throw error;
    }
    await db.update('sessions', { id: session.id }, { last_seen_at: new Date().toISOString() });
    // Feedback is for practice only.
    return c.json(current.is_practice ? { correct } : {});
  });

  return app;
}
