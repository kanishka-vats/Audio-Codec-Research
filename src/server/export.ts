import { Zip, ZipPassThrough } from 'fflate';
import { toCsv } from '../shared/csv.ts';
import { formatKey } from '../shared/keys.ts';
import { BACKGROUND_FIELDS, CONSENT_ITEMS } from '../shared/types.ts';
import type { Db, Files, KeyRow, RecordingRow, SessionRow } from './db.ts';
import { rootKeyId, sessionFlags } from './domain.ts';

async function load(db: Db) {
  const [keys, sessions, recordings, stimuli] = await Promise.all([
    db.select('participant_keys'), db.select('sessions'), db.select('recordings'), db.select('stimuli'),
  ]);
  return {
    keys: new Map(keys.map((k) => [k.id, k])),
    sessions: new Map(sessions.map((s) => [s.id, s])),
    recordings,
    stimuli: new Map(stimuli.map((s) => [`${s.list},${s.order_no},${s.item}`, s])),
  };
}

/**
 * One official clip per person and item: the newest take that is not rejected, across the original
 * session and its re-records. If every take is rejected, the newest one (its status says so).
 */
export function officialClips(
  recordings: RecordingRow[], sessions: Map<string, SessionRow>, keys: Map<string, KeyRow>,
): RecordingRow[] {
  const best = new Map<string, RecordingRow>();
  const rank = (r: RecordingRow) => `${r.status === 'rejected' ? 0 : 1}|${r.uploaded_at}`;
  for (const r of recordings) {
    const person = rootKeyId(keys.get(sessions.get(r.session_id)!.key_id)!);
    const slot = `${person}|${r.item}`;
    const current = best.get(slot);
    if (!current || rank(r) > rank(current)) best.set(slot, r);
  }
  return [...best.values()];
}

const CLIP_COLUMNS = [
  'recording_id', 'session_id', 'speaker_key_id', 'speaker_label', 'list', 'order', 'position', 'item', 'word', 'class', 'place',
  'storage_path', 'sample_rate', 'bit_depth', 'duration_ms', 'peak_dbfs', 'rms_dbfs', 'take_count', 'flags', 'status',
  'admin_note', 'session_completed', 'uploaded_at',
];

export async function clipsCsv(db: Db, onlySessions?: Set<string>): Promise<string> {
  const { keys, sessions, recordings, stimuli } = await load(db);
  const rows = officialClips(recordings, sessions, keys)
    .filter((r) => !onlySessions || onlySessions.has(r.session_id))
    .sort((a, b) => a.storage_path.localeCompare(b.storage_path))
    .map((r) => {
      const session = sessions.get(r.session_id)!;
      const key = keys.get(session.key_id)!;
      const person = keys.get(rootKeyId(key))!;
      const stimulus = stimuli.get(`${key.list},${key.order_no},${r.item}`);
      return {
        ...r, recording_id: r.id, speaker_key_id: person.id, speaker_label: person.label, list: key.list, order: key.order_no,
        word: stimulus?.word, class: stimulus?.class, place: stimulus?.place,
        flags: r.flags.join(';'), session_completed: !!session.completed_at,
      };
    });
  return toCsv(CLIP_COLUMNS, rows);
}

export async function sessionsCsv(db: Db): Promise<string> {
  const { keys, sessions, recordings } = await load(db);
  const bySession = Map.groupBy(recordings, (r) => r.session_id);
  const consentColumns = CONSENT_ITEMS.flatMap((i) => [`consent_${i.id}`, `consent_${i.id}_at`]);
  const backgroundColumns = BACKGROUND_FIELDS.map((f) => f.id);
  const columns = [
    'session_id', 'key_id', 'parent_key_id', 'key', 'label', 'role', 'list', 'order', 'block_id', 'started_at', 'completed_at',
    'completion_code', 'consent_version', ...consentColumns, 'consent_participate', ...backgroundColumns,
    'audio_context_rate', 'capture_method', 'user_agent', 'track_settings', 'flags',
  ];
  const rows = [...sessions.values()].sort((a, b) => a.started_at.localeCompare(b.started_at)).map((s) => {
    const key = keys.get(s.key_id)!;
    const consent = Object.fromEntries(
      Object.entries(s.consent.answers).flatMap(([id, a]) => [[`consent_${id}`, a.agreed], [`consent_${id}_at`, a.at]]),
    );
    return {
      ...s, ...s.background, ...consent, session_id: s.id, key_id: key.id, parent_key_id: key.parent_key_id,
      key: formatKey(key.key), label: key.label, list: key.list, order: key.order_no, block_id: key.block_id,
      flags: sessionFlags(s, bySession.get(s.id) ?? []).join(';'),
    };
  });
  return toCsv(columns, rows);
}

/** Streams an uncompressed zip, reading one file from storage at a time. */
export function zipStream(files: Files, paths: string[], metadataCsv: string): ReadableStream<Uint8Array> {
  let next = 0;
  let zip: Zip;
  const add = (name: string, bytes: Uint8Array) => {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(bytes, true);
  };
  return new ReadableStream({
    start(controller) {
      zip = new Zip((error, chunk, final) => {
        if (error) return controller.error(error);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      add('clips.csv', new TextEncoder().encode(metadataCsv));
    },
    async pull() {
      if (next >= paths.length) return zip.end();
      const path = paths[next++];
      const bytes = await files.read(path);
      // Failing the download is better than a zip that silently lacks clips.
      if (!bytes) throw new Error(`Missing in storage: ${path}`);
      add(path, bytes);
    },
  });
}
