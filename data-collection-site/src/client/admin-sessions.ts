import type { AdminClip, AdminSession, AdminSessionDetail, Overview } from '../shared/types.ts';
import { parseWav, samples16 } from '../shared/wav.ts';
import { api } from './api.ts';
import { act, mono, row, select, table, when } from './admin-ui.ts';
import { h } from './dom.ts';
import { flagList, panel, tip } from './ui.ts';

/** Peak envelope of the stored file, read directly so nothing resamples it. */
async function drawWaveform(canvas: HTMLCanvasElement, url: string) {
  const response = await fetch(url);
  if (!response.ok) return;
  const samples = samples16(parseWav(new Uint8Array(await response.arrayBuffer())));
  const context = canvas.getContext('2d')!;
  const step = samples.length / canvas.width;
  for (let x = 0; x < canvas.width; x++) {
    let peak = 0;
    for (let i = Math.floor(x * step); i < Math.floor((x + 1) * step); i++) peak = Math.max(peak, Math.abs(samples[i]));
    const height = Math.max(1, peak * canvas.height);
    context.fillRect(x, (canvas.height - height) / 2, 1, height);
  }
}

function clipRow(clip: AdminClip, observer: IntersectionObserver) {
  const canvas = h('canvas', { className: 'wave', width: 256, height: 48 });
  canvas.dataset.url = clip.url;
  observer.observe(canvas);
  const patch = (body: object) => void act(async () => {
    await api(`/api/admin/recordings/${clip.id}`, body, 'PATCH');
    return `Saved ${clip.item}`;
  });
  const status = select('status', ['pending', 'ok', 'flagged', 'rejected']);
  status.value = clip.status;
  status.onchange = () => patch({ status: status.value });
  return row([
    clip.position, clip.item, h('span', { lang: 'hi' }, clip.sentence),
    h('div', {}, canvas, h('audio', { controls: true, preload: 'none', src: clip.url })),
    mono(`${(clip.durationMs / 1000).toFixed(2)} s`), mono(`${clip.peakDbfs.toFixed(1)} dBFS`), mono(`${clip.sampleRate} Hz`),
    mono(clip.takeCount), h('div', {}, flagList(clip.flags)), status,
    h('input', { value: clip.note, 'aria-label': 'Note', onchange: (e: Event) => patch({ note: (e.target as HTMLInputElement).value }) }),
  ]);
}

export async function sessionPage(id: string): Promise<Node[]> {
  const session = await api<AdminSessionDetail>(`/api/admin/sessions/${encodeURIComponent(id)}`);
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const canvas = entry.target as HTMLCanvasElement;
      void drawWaveform(canvas, canvas.dataset.url!);
    }
  });
  const pairs = (record: [string, string][]) => table(['Question', 'Answer'], record.map((p) => row(p)), 'Not answered yet.');
  return [
    panel(`${session.label || '(no label)'} · ${session.list ? `${session.list} order ${session.order}` : `block ${session.blockId}`}`, 'rose',
      h('p', { className: 'mono' }, `Started ${when(session.startedAt)} · completed ${when(session.completedAt)} · ${session.sampleRate ?? '–'} Hz`),
      session.flags.length ? flagList(session.flags) : h('p', {}, 'No session warnings.'),
      h('details', {}, h('summary', {}, `Consent answers (version ${session.consentVersion})`),
        pairs(Object.entries(session.consent).map(([k, v]) => [k, `${v.agreed ? 'yes' : 'no'} (${when(v.at)})`]))),
      h('details', {}, h('summary', {}, 'Background answers'), pairs(Object.entries(session.background ?? {}))),
    ),
    ...(session.role === 'speaker'
      ? [
          panel('Clips', 'sky',
            h('p', {}, h('a', { className: 'button', href: `/api/admin/export/audio.zip?session=${session.id}`, download: '' }, 'Download this session’s audio (ZIP)')),
            h('p', { className: 'subtitle' }, 'Audio links expire after 5 minutes; reload the page to renew them.'),
            tip('What do the statuses mean?', 'pending: not reviewed. ok: good. flagged: has a problem, check it. rejected: left out of the clip CSV. Flagged and rejected clips are pre-ticked under Re-record… on the Keys tab.'),
            table(['#', 'Item', 'Sentence', 'Audio', 'Duration', 'Peak', 'Rate', 'Takes', 'Flags', 'Status', 'Note'],
              session.clips.map((clip) => clipRow(clip, observer)), 'No clips uploaded yet.')),
        ]
      : [h('p', {}, 'Listening sessions have no clips. Export their answers on the Listening tab.')]),
  ];
}

export async function sessionsPage(): Promise<Node[]> {
  const sessions = await api<AdminSession[]>('/api/admin/sessions');
  return [panel('All sessions', 'rose',
    table(['Open session', 'Role', 'Task', 'Started', 'Completed', 'Sample rate', 'Warnings', 'Flagged clips'], sessions.map((s) =>
      row([
        h('a', { href: `#session/${s.id}` }, `Review ${s.label || '(no label)'} →`), s.role,
        s.list ? `${s.list} · order ${s.order}` : `block ${s.blockId}`, mono(when(s.startedAt)), mono(when(s.completedAt)),
        mono(s.sampleRate ? `${s.sampleRate} Hz` : '–'), h('div', {}, flagList(s.flags)), mono(s.flaggedClips),
      ])), 'No sessions yet. One appears when someone opens their link and agrees to the consent form. Create keys on the Keys tab.'))];
}

export async function overviewPage(): Promise<Node[]> {
  const o = await api<Overview>('/api/admin/overview');
  const link = (href: string, text: string) => h('a', { href, download: '' }, text);
  return [
    panel('Completed speakers', 'mint',
      h('p', { className: 'subtitle' }, 'Keep the four reading orders roughly even within each list. Re-recordings are not counted.'),
      table(['List', 'Order 1', 'Order 2', 'Order 3', 'Order 4', 'Total'],
        o.completed.map((c) => row([c.list, ...c.orders, c.orders.reduce((a, b) => a + b, 0)])))),
    panel('Recording quality', 'yellow',
      table(['Measure', 'Count'], [
        row(['Clips uploaded', o.clips]), row(['Flagged clips (need a listen)', o.flagged]), row(['Rejected clips', o.rejected]),
        row(['Sessions below 48 kHz', o.sessionsBelow48k]), row(['Sessions with audio processing left on', o.sessionsProcessingOn]),
      ])),
    panel('Export', 'sky',
      h('div', { className: 'downloads' },
        link('/api/admin/export/clips.csv', 'Export clip details (CSV)'),
        link('/api/admin/export/sessions.csv', 'Export consent, background and devices (CSV)'),
        link('/api/admin/export/audio.zip', 'Download all completed audio (ZIP)'),
      )),
  ];
}
