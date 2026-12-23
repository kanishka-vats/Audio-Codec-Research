import type { AdminKey, ListeningBlock } from '../shared/types.ts';
import { api } from './api.ts';
import { act, row, select, table } from './admin-ui.ts';
import { h } from './dom.ts';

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
      const result = await api<{ blocks: string[]; trials: number; warnings: string[] }>('/api/admin/listening/import', data);
      return [`Imported ${result.trials} trials in block(s) ${result.blocks.join(', ')}.`, ...result.warnings].join(' ');
    }),
  },
    h('label', {}, 'Manifest CSV', h('input', { type: 'file', name: 'manifest', accept: '.csv', required: true })),
    h('label', {}, 'Audio files (WAV)', h('input', { type: 'file', name: 'audio', accept: '.wav', multiple: true, required: true })),
    h('button', { type: 'submit', className: 'primary' }, 'Import trials'),
  );

  const keyForm = h('form', {
    className: 'row',
    onsubmit: submit(async (data) => {
      await api('/api/admin/keys', { role: 'listener', ...Object.fromEntries(data) });
      return 'Listener key created. Copy it from the Keys page.';
    }),
  },
    h('label', {}, 'Block', select('blockId', blocks.map((b) => b.blockId))),
    h('label', {}, 'This listener also recorded as',
      select('selfSpeakerKeyId', [['', 'did not record'], ...speakers.map((k): [string, string] => [k.id, `${k.label || k.key} (${k.list} ${k.order})`])])),
    h('label', {}, 'Label (name)', h('input', { name: 'label', maxLength: 100 })),
    h('button', { type: 'submit', className: 'primary' }, 'Create listener key'),
  );

  return [
    h('h2', {}, 'Import'),
    importForm,
    h('h2', {}, 'Blocks'),
    table(['Block', 'Practice', 'Trials', 'Catch', 'Listener keys'], blocks.map((b) => row([b.blockId, b.practice, b.trials, b.catches, b.listeners]))),
    ...(blocks.length ? [h('h2', {}, 'New listener'), keyForm] : []),
    h('p', {}, h('a', { href: '/api/admin/export/responses.csv', download: '' }, 'Export responses (CSV)')),
  ];
}
