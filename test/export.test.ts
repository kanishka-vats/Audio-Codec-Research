import { describe, expect, test } from 'bun:test';
import { unzipSync } from 'fflate';
import { parseCsv } from '../src/shared/csv.ts';
import { parseWav } from '../src/shared/wav.ts';
import { harness } from './helpers.ts';

const records = (text: string) => {
  const [header, ...rows] = parseCsv(text);
  return rows.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i]])));
};

test('review, re-record, overview and exports', async () => {
  const h = harness();
  const admin = await h.admin();
  await h.request('/api/admin/stimuli/import', admin, {});
  const [key] = await h.createKeys(admin, { role: 'speaker', list: 'pilot', label: '=Asha' });
  const first = await h.join(key.key);
  const { sentences } = (await h.request('/api/p/state', first.cookie)).json.speaker;
  for (const item of ['ROOM_TONE', ...sentences.map((s: { item: string }) => s.item)]) await h.upload(first.cookie, item);
  await h.request('/api/p/complete', first.cookie, {});

  const detail = (await h.request(`/api/admin/sessions/${first.sessionId}`, admin)).json;
  expect(detail.clips).toHaveLength(29);
  const clip = detail.clips.find((c: { item: string }) => c.item === 'F10');
  expect((await h.request(`/api/admin/recordings/${clip.id}`, admin, { status: 'rejected', note: 'cough' }, 'PATCH')).status).toBe(200);
  expect((await h.request(`/api/admin/recordings/${clip.id}`, admin, { status: 'great' }, 'PATCH')).status).toBe(400);

  // Re-record one item with a follow-up key, which may record nothing else.
  const rerecord = (await h.request(`/api/admin/keys/${key.id}/rerecord`, admin, { items: ['F10'] })).json;
  const second = await h.join(rerecord.key);
  expect((await h.upload(second.cookie, 'N06a')).status).toBe(403);
  await h.upload(second.cookie, 'ROOM_TONE');
  await h.upload(second.cookie, 'F10');
  expect((await h.request('/api/p/complete', second.cookie, {})).status).toBe(200);

  const overview = (await h.request('/api/admin/overview', admin)).json;
  expect(overview.completed[0]).toEqual({ list: 'pilot', orders: [1, 0, 0, 0] });
  expect(overview).toMatchObject({ clips: 31, rejected: 1 });

  const clips = records((await h.request('/api/admin/export/clips.csv', admin)).text);
  expect(clips).toHaveLength(29);
  const official = clips.find((c) => c.item === 'F10')!;
  expect(official).toMatchObject({ session_id: second.sessionId, speaker_key_id: key.id, word: 'हवा', status: 'pending' });
  // Spreadsheet formulas in typed text are defused.
  expect(official.speaker_label).toBe("'=Asha");

  const sessions = records((await h.request('/api/admin/export/sessions.csv', admin)).text);
  expect(sessions.map((s) => s.consent_release)).toEqual(['false', 'false']);

  const zip = await h.app.request('/api/admin/export/audio.zip', { headers: { cookie: admin } });
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  const wavs = Object.keys(entries).filter((n) => n.endsWith('.wav'));
  expect(wavs).toHaveLength(31);
  expect(parseWav(entries[wavs[0]]).sampleRate).toBe(48000);
  expect(records(new TextDecoder().decode(entries['clips.csv']))).toHaveLength(29);
});

describe('exports need the admin', () => {
  test.each(['clips.csv', 'sessions.csv', 'audio.zip'])('%s', async (name) => {
    const h = harness();
    expect((await h.request(`/api/admin/export/${name}`)).status).toBe(401);
  });
});
