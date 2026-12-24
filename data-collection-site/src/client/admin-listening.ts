import type { AdminKey, ListeningBlock } from '../shared/types.ts';
import { inviteEditor, openInvites } from './admin-invite.ts';
import { api } from './api.ts';
import { act, field, flash, glossary, row, select, table } from './admin-ui.ts';
import { h } from './dom.ts';
import { panel, tip } from './ui.ts';

export async function listeningPage(): Promise<Node[]> {
  const [blocks, keys] = await Promise.all([api<ListeningBlock[]>('/api/admin/listening/blocks'), api<AdminKey[]>('/api/admin/keys')]);
  const speakers = keys.filter((k) => k.role === 'speaker' && !k.parentKeyId);

  /** Runs a form and then redraws the page. */
  const submit = (action: (data: FormData) => Promise<string>) => (event: Event) => {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    void act(async () => {
      const message = await action(data);
      dispatchEvent(new Event('redraw'));
      return message;
    });
  };

  const importForm = h('form', {
    className: 'row',
    onsubmit: submit(async (data) => {
      const audio: Record<string, string> = {};
      const chosen = data.getAll('audio') as File[];
      for (const [i, file] of chosen.entries()) {
        flash.textContent = `Uploading ${i + 1} of ${chosen.length}…`;
        const upload = new FormData();
        upload.set('file', file);
        audio[file.name] = (await api<{ path: string }>('/api/admin/listening/audio', upload)).path;
      }
      const manifest = await (data.get('manifest') as File).text();
      const result = await api<{ blocks: string[]; trials: number; warnings: string[] }>('/api/admin/listening/import', { manifest, audio });
      return [`Imported ${result.trials} trials in block(s) ${result.blocks.join(', ')}.`, ...result.warnings].join(' ');
    }),
  },
    field('Manifest CSV', h('input', { type: 'file', name: 'manifest', accept: '.csv', required: true }),
      tip('What is this?', 'A table with one line per trial: block, audio file, the two words, the right answer and the codec condition.')),
    field('Audio files (WAV)', h('input', { type: 'file', name: 'audio', accept: '.wav', multiple: true, required: true }),
      tip('Which files?', 'Every WAV named in the manifest, each under 4.5 MB.')),
    h('button', { type: 'submit', className: 'primary' }, 'Import trials'),
  );

  const keyForm = h('form', {
    className: 'row',
    onsubmit: submit(async (data) => {
      const { ids } = await api<{ ids: string[] }>('/api/admin/keys', { role: 'listener', ...Object.fromEntries(data) });
      openInvites.add(ids[0]);
      return 'Listener key created';
    }),
  },
    field('Block', select('blockId', blocks.map((b) => b.blockId)), tip('What is a block?', 'The set of trials one listener does in one sitting.')),
    field('This listener also recorded as',
      select('selfSpeakerKeyId', [['', 'did not record'], ...speakers.map((k): [string, string] => [k.id, `${k.label || k.key} (${k.list} ${k.order})`])]),
      tip('Why ask?', 'So nobody judges their own voice: a block containing this person’s recordings is refused.')),
    field('Label (name)', h('input', { name: 'label', maxLength: 100, placeholder: "Friend's name" })),
    h('button', { type: 'submit', className: 'primary' }, 'Create listener key'),
  );

  return [
    panel('1. Import trials', 'yellow', importForm),
    panel('2. Blocks', 'sky',
      glossary([
        ['Block', 'One listener’s sitting: 3 practice trials first (with right/wrong feedback), then the real trials (no feedback).'],
        ['Trial', 'The listener hears a clip and picks which of two words it was.'],
        ['Catch trial', 'An easy check that the listener is paying attention.'],
        ['Self-exclusion', 'A person who recorded is never given a block containing their own voice.'],
      ]),
      table(['Block', 'Practice', 'Trials', 'Catch', 'Listener keys'], blocks.map((b) => row([b.blockId, b.practice, b.trials, b.catches, b.listeners])),
        'No blocks yet. Import a manifest CSV and its WAV files above to get started.')),
    panel('3. Invite a listener', 'mint',
      ...(blocks.length
        ? [h('p', { className: 'subtitle' }, 'A listener key is for the listening test only; it cannot record.'), keyForm]
        : [h('p', { className: 'empty' }, 'Import a block first, then create listener keys here.')]),
      ...keys.filter((k) => k.role === 'listener' && k.status === 'not started' && openInvites.has(k.id)).map(inviteEditor)),
    panel('Results', 'rose',
      h('p', { className: 'subtitle' }, 'Includes the codec condition and right answers: do not share it with listeners.'),
      h('a', { className: 'button', href: '/api/admin/export/responses.csv', download: '' }, 'Export responses (CSV)')),
  ];
}
