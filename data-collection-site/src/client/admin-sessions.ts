import type { AdminClip, AdminSession, AdminSessionDetail, Overview } from '../shared/types.ts';
import { parseWav, samples16 } from '../shared/wav.ts';
import { api } from './api.ts';
import { act, row, select, table, when } from './admin-ui.ts';
import { h } from './dom.ts';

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
    `${(clip.durationMs / 1000).toFixed(2)} s`, `${clip.peakDbfs.toFixed(1)} dBFS`, `${clip.sampleRate} Hz`,
    clip.takeCount, clip.flags.join(', ') || '–', status,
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
  const pairs = (record: [string, string][]) => table(['Question', 'Answer'], record.map((p) => row(p)));
  return [
    h('h2', {}, `${session.label || '(no label)'} · ${session.list ? `${session.list} order ${session.order}` : `block ${session.blockId}`}`),
    h('p', {}, `Started ${when(session.startedAt)} · completed ${when(session.completedAt)} · ${session.sampleRate ?? '–'} Hz`),
    session.flags.length ? h('p', { className: 'warning' }, session.flags.join(', ')) : h('p', {}, 'No session warnings.'),
    h('details', {}, h('summary', {}, `Consent (version ${session.consentVersion})`),
      pairs(Object.entries(session.consent).map(([k, v]) => [k, `${v.agreed ? 'yes' : 'no'} (${when(v.at)})`]))),
    h('details', {}, h('summary', {}, 'Background'), pairs(Object.entries(session.background ?? {}))),
    ...(session.role === 'speaker'
      ? [
          h('p', {}, h('a', { href: `/api/admin/export/audio.zip?session=${session.id}`, download: '' }, 'Download this session (zip)'),
            ' · Audio links expire after 5 minutes; reload the page to renew them.'),
          table(['#', 'Item', 'Sentence', 'Audio', 'Duration', 'Peak', 'Rate', 'Takes', 'Flags', 'Status', 'Note'],
            session.clips.map((clip) => clipRow(clip, observer))),
        ]
      : []),
  ];
}

export async function sessionsPage(): Promise<Node[]> {
  const sessions = await api<AdminSession[]>('/api/admin/sessions');
  return [table(['Label', 'Role', 'Assignment', 'Started', 'Completed', 'Sample rate', 'Warnings', 'Flagged clips'], sessions.map((s) =>
    row([
      h('a', { href: `#session/${s.id}` }, s.label || '(no label)'), s.role,
      s.list ? `${s.list} · order ${s.order}` : `block ${s.blockId}`, when(s.startedAt), when(s.completedAt),
      s.sampleRate ? `${s.sampleRate} Hz` : '–', s.flags.join(', ') || '–', s.flaggedClips,
    ])))];
}

export async function overviewPage(): Promise<Node[]> {
  const o = await api<Overview>('/api/admin/overview');
  const link = (href: string, text: string) => h('li', {}, h('a', { href, download: '' }, text));
  return [
    h('h2', {}, 'Completed speakers'),
    table(['List', 'Order 1', 'Order 2', 'Order 3', 'Order 4', 'Total'],
      o.completed.map((c) => row([c.list, ...c.orders, c.orders.reduce((a, b) => a + b, 0)]))),
    h('h2', {}, 'Totals'),
    table(['Measure', 'Count'], [
      row(['Clips uploaded', o.clips]), row(['Flagged clips', o.flagged]), row(['Rejected clips', o.rejected]),
      row(['Sessions below 48 kHz', o.sessionsBelow48k]), row(['Sessions with processing not disabled', o.sessionsProcessingOn]),
    ]),
    h('h2', {}, 'Export'),
    h('ul', {},
      link('/api/admin/export/clips.csv', 'Clip metadata (CSV)'),
      link('/api/admin/export/sessions.csv', 'Sessions: consent, background, device (CSV)'),
      link('/api/admin/export/audio.zip', 'Audio of all completed sessions (zip)'),
    ),
  ];
}
