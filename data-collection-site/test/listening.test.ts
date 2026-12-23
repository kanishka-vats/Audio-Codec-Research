import { describe, expect, test } from 'bun:test';
import { parseCsv } from '../src/shared/csv.ts';
import { encodeWav, parseWav } from '../src/shared/wav.ts';
import { harness } from './helpers.ts';

const HEADER = 'block_id,trial_no,audio_file,option_plain,option_aspirated,correct_class,is_practice,is_catch,condition,source_speaker_key_id,source_item';
const CONDITION = 'SECRETCODEC';

function wavWithTag(tag: string): Uint8Array {
  const wav = new Uint8Array(encodeWav(new Float32Array(4800).fill(0.1), 48000));
  const chunk = new Uint8Array([...new TextEncoder().encode('LIST'), tag.length, 0, 0, 0, ...new TextEncoder().encode(tag)]);
  const out = new Uint8Array(wav.length + chunk.length);
  out.set(wav);
  out.set(chunk, wav.length);
  return out;
}

/** Uploads five files one by one, then the manifest, as the admin page does. */
async function importBlock(h: ReturnType<typeof harness>, admin: string, source: string, block = 'B1') {
  const rows = [1, 2, 3, 4, 5].map((n) =>
    [block, n, `${CONDITION}_${n}.wav`, 'कोना', 'खोना', n % 2 ? 'plain' : 'aspirated', n <= 3, n === 5, CONDITION, source, 'T03a'].join(','));
  const audio: Record<string, string> = {};
  for (let n = 1; n <= 5; n++) {
    const data = new FormData();
    data.set('file', new File([wavWithTag(`${CONDITION}!!`).slice()], `${CONDITION}_${n}.wav`));
    audio[`${CONDITION}_${n}.wav`] = (await h.request('/api/admin/listening/audio', admin, data)).json.path;
  }
  return h.request('/api/admin/listening/import', admin, { manifest: [HEADER, ...rows].join('\n'), audio });
}

async function setup() {
  const h = harness();
  const admin = await h.admin();
  await h.request('/api/admin/stimuli/import', admin, {});
  const [speaker, other] = await h.createKeys(admin, { role: 'speaker', list: 'pilot', count: 2 });
  const imported = await importBlock(h, admin, speaker.id);
  expect(imported.json).toMatchObject({ trials: 5, warnings: [] });
  return { ...h, adminCookie: admin, speaker, other };
}

describe('listening', () => {
  test('a listener cannot be given their own voice', async () => {
    const h = await setup();
    const { request, adminCookie, speaker, other } = h;
    const make = (self: string) => request('/api/admin/keys', adminCookie, { role: 'listener', blockId: 'B1', selfSpeakerKeyId: self });
    expect((await make(speaker.id)).status).toBe(409);
    expect((await make(other.id)).status).toBe(200);
    // Re-importing may not slip the listener's voice into their block either.
    expect((await importBlock(h, adminCookie, other.id)).status).toBe(409);
  });

  test('a block runs without revealing condition or answer, and exports with both', async () => {
    const h = await setup();
    const [key] = await h.createKeys(h.adminCookie, { role: 'listener', blockId: 'B1' });
    const listener = await h.join(key.key);
    await h.request('/api/p/background', listener.cookie, {
      native_languages: 'Hindi', home_language: 'Hindi', region: 'Delhi', age_band: '25-34', device_type: 'phone', microphone: 'built-in',
    });

    for (const path of h.stored.keys()) {
      expect(path).toMatch(/^listening\/[0-9a-f-]{36}\.wav$/);
      expect(new TextDecoder().decode(h.stored.get(path))).not.toContain(CONDITION);
      expect(parseWav(h.stored.get(path)!).data.length).toBe(9600);
    }

    const seen: string[] = [];
    let previous = '';
    for (let n = 1; n <= 5; n++) {
      const response = await h.request('/api/l/trial', listener.cookie);
      seen.push(response.text);
      const step = response.json;
      expect(Object.keys(step).sort()).toEqual(['audioUrl', 'done', 'left', 'number', 'practice', 'right', 'total', 'trialId']);
      expect([step.practice, step.number, step.total]).toEqual(n <= 3 ? [true, n, 3] : [false, n - 3, 2]);
      // A reload shows the same buttons.
      expect((await h.request('/api/l/trial', listener.cookie)).json.left).toBe(step.left);

      const answer = { trialId: step.trialId, choice: step.left === 'कोना' ? 'left' : 'right', rtMs: 512.4, nPlays: 2 };
      expect((await h.request('/api/l/answer', listener.cookie, { ...answer, nPlays: 3 })).status).toBe(400);
      const result = await h.request('/api/l/answer', listener.cookie, answer);
      seen.push(result.text);
      expect(result.json).toEqual(n <= 3 ? { correct: n % 2 === 1 } : {});
      expect((await h.request('/api/l/answer', listener.cookie, answer)).status).toBe(409);
      if (previous) expect((await h.request('/api/l/answer', listener.cookie, { ...answer, trialId: previous })).status).toBe(409);
      previous = step.trialId;
    }
    const done = await h.request('/api/l/trial', listener.cookie);
    expect(done.json.done).toBe(true);
    seen.push(done.text, (await h.request('/api/p/state', listener.cookie)).text);
    for (const text of seen) {
      expect(text).not.toContain(CONDITION);
      expect(text).not.toContain('correct_class');
      expect(text).not.toContain('T03a');
    }

    const [header, ...rows] = parseCsv((await h.request('/api/admin/export/responses.csv', h.adminCookie)).text);
    expect(rows).toHaveLength(5);
    const first = Object.fromEntries(header.map((name, i) => [name, rows[0][i]]));
    expect(first).toMatchObject({ condition: CONDITION, chosen_class: 'plain', rt_ms: '512', n_plays: '2', session_completed: 'true' });
  });

  test('a listener cannot use speaker endpoints, nor a speaker listener ones', async () => {
    const h = await setup();
    const [key] = await h.createKeys(h.adminCookie, { role: 'listener', blockId: 'B1' });
    const listener = await h.join(key.key);
    const speaker = await h.join(h.speaker.key);
    expect((await h.request('/api/p/uploads', listener.cookie, { item: 'F10' })).status).toBe(403);
    expect((await h.request('/api/l/trial', speaker.cookie)).status).toBe(403);
    expect((await h.request('/api/admin/export/responses.csv', listener.cookie)).status).toBe(401);
  });

  test('a manifest with problems imports nothing', async () => {
    const h = await setup();
    const response = await importBlock(h, h.adminCookie, 'not-a-key', 'B2');
    expect(response.status).toBe(422);
    expect(response.json.error).toContain('unknown source_speaker_key_id');
    expect(await h.db.select('listening_trials', { block_id: 'B2' })).toEqual([]);
  });
});
