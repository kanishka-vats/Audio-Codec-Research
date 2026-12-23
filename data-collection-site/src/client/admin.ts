import { LISTS, type AdminKey, type AdminSessionDetail } from '../shared/types.ts';
import type { Stimulus } from '../shared/stimuli.ts';
import { inviteEditor, openInvites } from './admin-invite.ts';
import { listeningPage } from './admin-listening.ts';
import { overviewPage, sessionPage, sessionsPage } from './admin-sessions.ts';
import { act, flash, select, table, when, type Page } from './admin-ui.ts';
import { api, ApiError } from './api.ts';
import { h, show } from './dom.ts';

const PAGES: Record<string, Page> = {
  overview: { title: 'Overview', render: overviewPage },
  keys: { title: 'Keys', render: keysPage },
  sessions: { title: 'Sessions', render: sessionsPage },
  session: { title: '', render: sessionPage },
  stimuli: { title: 'Stimuli', render: stimuliPage },
  listening: { title: 'Listening', render: listeningPage },
};

const copy = (label: string, text: string) =>
  h('button', { className: 'small', onclick: () => void act(async () => { await navigator.clipboard.writeText(text); return `Copied ${label}`; }) }, `Copy ${label}`);

function createKeyForm(): HTMLFormElement {
  return h('form', {
    className: 'row',
    onsubmit: (event: Event) => {
      event.preventDefault();
      const data = new FormData(event.target as HTMLFormElement);
      void act(async () => {
        const { ids } = await api<{ ids: string[] }>('/api/admin/keys', { role: 'speaker', ...Object.fromEntries(data), count: Number(data.get('count')) });
        if (ids.length === 1) openInvites.add(ids[0]);
        await route();
        return `Created ${ids.length} key(s)`;
      });
    },
  },
    h('label', {}, 'List', select('list', LISTS)),
    h('label', {}, 'Order', select('order', [['auto', 'next in rotation'], '1', '2', '3', '4'])),
    h('label', {}, 'How many', h('input', { name: 'count', type: 'number', min: '1', max: '100', value: '1' })),
    h('label', {}, 'Label (name)', h('input', { name: 'label', maxLength: 100 })),
    h('button', { type: 'submit', className: 'primary' }, 'Create speaker keys'),
  );
}

async function rerecordPanel(key: AdminKey, panel: HTMLElement) {
  if (panel.childElementCount) return panel.replaceChildren();
  const stimuli = await api<Stimulus[]>('/api/admin/stimuli');
  const rows = stimuli.filter((s) => s.list === key.list && s.order_no === key.order);
  // Clips already marked as a problem start out ticked.
  const clips = key.sessionId ? (await api<AdminSessionDetail>(`/api/admin/sessions/${key.sessionId}`)).clips : [];
  const bad = new Set(clips.filter((c) => c.status === 'flagged' || c.status === 'rejected').map((c) => c.item));
  const boxes = rows.map((s) => h('input', { type: 'checkbox', value: s.item, checked: bad.has(s.item) }));
  panel.replaceChildren(
    h('p', {}, 'Items to record again:'),
    h('div', { className: 'items' }, ...rows.map((s, i) => h('label', {}, boxes[i], ` ${s.position}. ${s.item} ${s.word}`))),
    h('button', {
      onclick: () => void act(async () => {
        const { id } = await api<{ id: string }>(`/api/admin/keys/${key.id}/rerecord`, { items: boxes.filter((b) => b.checked).map((b) => b.value) });
        openInvites.add(id);
        await route();
        return 'Re-record key created';
      }),
    }, 'Create re-record key'),
  );
}

async function keysPage(): Promise<Node[]> {
  const keys = await api<AdminKey[]>('/api/admin/keys');
  const patch = (key: AdminKey, body: object) => act(async () => {
    await api(`/api/admin/keys/${key.id}`, body, 'PATCH');
    if ('revoked' in body) await route();
    return 'Saved';
  });
  const rows = keys.flatMap((key) => {
    const panel = h('td', { colSpan: 9 });
    // A revoked or used key cannot start anything, so there is nothing to invite to.
    const usable = key.status !== 'revoked' && key.status !== 'completed';
    const invite = h('td', { colSpan: 9 }, usable && openInvites.has(key.id) && inviteEditor(key));
    const toggleInvite = () => {
      if (openInvites.delete(key.id)) return invite.replaceChildren();
      openInvites.add(key.id);
      invite.replaceChildren(inviteEditor(key));
    };
    const row = h('tr', {},
      h('td', {}, h('input', { value: key.label, 'aria-label': 'Label', onchange: (e: Event) => void patch(key, { label: (e.target as HTMLInputElement).value }) }),
        key.sessionId && h('a', { href: `#session/${key.sessionId}` }, ' session')),
      h('td', {}, h('code', {}, key.key), h('br'), copy('key', key.key), copy('link', key.link)),
      h('td', {}, key.role === 'speaker' ? `${key.list} · order ${key.order}` : `block ${key.blockId}`),
      h('td', { className: `status-${key.status.replace(' ', '-')}` }, key.status),
      h('td', {}, `${key.done}/${key.total}`),
      h('td', {}, key.activeNow && h('strong', { className: 'active-now' }, 'Active now '), when(key.lastActivity)),
      h('td', {}, key.flags.join(', ')),
      h('td', {}, h('input', { value: key.notes, 'aria-label': 'Notes', onchange: (e: Event) => void patch(key, { notes: (e.target as HTMLInputElement).value }) })),
      h('td', {},
        usable && h('button', { className: 'small', onclick: toggleInvite }, 'Invite message…'),
        h('button', { className: 'small', onclick: () => void patch(key, { revoked: key.status !== 'revoked' }) }, key.status === 'revoked' ? 'Un-revoke' : 'Revoke'),
        key.role === 'speaker' && h('button', { className: 'small', onclick: () => void act(() => rerecordPanel(key, panel)) }, 'Re-record…'),
      ),
    );
    return [row, h('tr', {}, invite), h('tr', {}, panel)];
  });
  return [createKeyForm(), table(['Label', 'Key', 'Assignment', 'Status', 'Progress', 'Last activity', 'Flags', 'Notes', ''], rows)];
}

async function stimuliPage(): Promise<Node[]> {
  const stimuli = await api<Stimulus[]>('/api/admin/stimuli');
  const reimport = h('button', {
    className: 'primary',
    onclick: () => void act(async () => {
      const result = await api<{ changed: string[]; rows: number }>('/api/admin/stimuli/import', {});
      await route();
      return result.changed.length ? `Imported: ${result.changed.join('; ')}` : 'File matches what is already imported';
    }),
  }, 'Import from data/reading_orders.csv');
  const groups = [...Map.groupBy(stimuli, (s) => `${s.list}, order ${s.order_no}`)];
  return [
    reimport,
    ...groups.map(([name, rows]) =>
      h('details', {}, h('summary', {}, `${name} (${rows.length} sentences)`),
        table(['#', 'Item', 'Type', 'Class', 'Place', 'Sentence'], rows.map((s) =>
          h('tr', {}, ...[s.position, s.item, s.type, s.class, s.place, s.sentence].map((v) => h('td', {}, v))))))),
  ];
}

function loginPage() {
  show(
    h('h1', {}, 'Admin'),
    h('form', {
      onsubmit: (event: Event) => {
        event.preventDefault();
        const data = new FormData(event.target as HTMLFormElement);
        void act(async () => {
          await api('/api/admin/login', Object.fromEntries(data));
          await route();
        });
      },
    },
      h('label', { className: 'field' }, 'Username', h('input', { name: 'username', autocomplete: 'username', required: true })),
      h('label', { className: 'field' }, 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
      h('button', { type: 'submit', className: 'primary' }, 'Sign in'),
    ),
    flash,
  );
}

async function route() {
  const [name, arg = ''] = location.hash.slice(1).split('/');
  const page = PAGES[name] ?? PAGES.keys;
  try {
    const { consentReady } = await api<{ consentReady: boolean }>('/api/admin/me');
    const content = await page.render(arg);
    show(
      h('nav', {},
        ...Object.entries(PAGES).filter(([, p]) => p.title).map(([id, p]) => h('a', { href: `#${id}` }, p.title)),
        h('button', { className: 'small', onclick: () => void act(async () => { await api('/api/admin/logout', {}); loginPage(); }) }, 'Sign out'),
      ),
      ...(consentReady ? [] : [h('p', { className: 'warning' }, 'consent_form.md is empty or missing: participants cannot start.')]),
      h('h1', {}, page.title || 'Session'),
      flash,
      ...content,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return loginPage();
    flash.textContent = (error as Error).message;
    if (!flash.isConnected) show(flash);
  }
}

addEventListener('hashchange', () => {
  flash.textContent = '';
  void route();
});
// A page asks for this after changing data; unlike navigation it keeps the status line.
addEventListener('redraw', () => void route());
void route();
