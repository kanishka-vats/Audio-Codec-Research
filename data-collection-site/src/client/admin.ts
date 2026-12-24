import { LISTS, type AdminKey, type AdminSessionDetail } from '../shared/types.ts';
import type { Stimulus } from '../shared/stimuli.ts';
import { inviteEditor, openInvites } from './admin-invite.ts';
import { listeningPage } from './admin-listening.ts';
import { overviewPage, sessionPage, sessionsPage } from './admin-sessions.ts';
import { act, field, flash, glossary, mono, select, table, when, type Page } from './admin-ui.ts';
import { api, ApiError } from './api.ts';
import { h, show } from './dom.ts';
import { flagList, panel, tip } from './ui.ts';

const PAGES: Record<string, Page> = {
  overview: { title: 'Overview', subtitle: 'Check study progress and recording quality, and export the data.', render: overviewPage },
  keys: { title: 'Keys', subtitle: 'Invite people: create their private keys, send links and follow their progress.', render: keysPage },
  sessions: { title: 'Sessions', subtitle: 'Listen to what people recorded, review clips and read their consent answers.', render: sessionsPage },
  session: { title: '', subtitle: 'Listen to each clip, then mark it ok, flagged or rejected.', render: sessionPage },
  stimuli: { title: 'Stimuli', subtitle: 'The Hindi carrier sentences that speakers read aloud, imported from data/reading_orders.csv.', render: stimuliPage },
  listening: { title: 'Listening', subtitle: 'Run the two-choice listening test: upload trial blocks and invite listeners.', render: listeningPage },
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
    field('List', select('list', LISTS.map((l): [string, string] => [l, l === 'pilot' ? 'pilot (trial run)' : 'test (main study)'])),
      tip('Which list?', 'The set of sentences the speaker reads. pilot: the trial run to check the setup. test: the main study.')),
    field('Order', select('order', [['auto', 'next in rotation'], '1', '2', '3', '4']),
      tip('Why orders?', 'Each list has 4 shuffled sentence orders, so that position in the list does not bias results. "Next in rotation" picks the least-used order, keeping groups balanced.')),
    field('How many', h('input', { name: 'count', type: 'number', min: '1', max: '100', value: '1' })),
    field('Label (name)', h('input', { name: 'label', maxLength: 100, placeholder: "Friend's name" }),
      tip('Who sees this?', 'Only you, plus the greeting in the invite message.')),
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
    h('p', {}, h('strong', {}, 'Items to record again:')),
    h('p', { className: 'subtitle' }, 'Creates a new link for only the ticked sentences (flagged and rejected ones are pre-ticked). It stays tied to this speaker’s original key, and earlier clips are kept.'),
    h('div', { className: 'items' }, ...rows.map((s, i) => h('label', {}, boxes[i], ` ${s.position}. ${s.item} ${s.word}`))),
    h('button', {
      onclick: () => void act(async () => {
        const { id } = await api<{ id: string }>(`/api/admin/keys/${key.id}/rerecord`, { items: boxes.filter((b) => b.checked).map((b) => b.value) });
        openInvites.add(id);
        await route();
        return 'Re-record link created: send the invite message below';
      }),
    }, 'Create re-record link'),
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
    const extra = h('td', { colSpan: 9 });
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
        key.sessionId && h('a', { href: `#session/${key.sessionId}` }, 'Open session')),
      h('td', {}, h('code', {}, key.key), h('br'), copy('key', key.key), copy('link', key.link)),
      h('td', {}, key.role === 'speaker'
        ? `Speaker · ${key.list} · order ${key.order}${key.items ? ` · re-record ${key.items.length}` : ''}`
        : `Listener · block ${key.blockId}`),
      h('td', {}, h('span', { className: `badge status-${key.status.replace(' ', '-')}` }, key.status)),
      h('td', {}, mono(`${key.done}/${key.total}`)),
      h('td', {}, key.activeNow && h('span', { className: 'badge active-now' }, 'Active now'), ' ', mono(when(key.lastActivity))),
      h('td', {}, flagList(key.flags)),
      h('td', {}, h('input', { value: key.notes, 'aria-label': 'Notes', onchange: (e: Event) => void patch(key, { notes: (e.target as HTMLInputElement).value }) })),
      h('td', {},
        usable && h('button', { className: 'small', onclick: toggleInvite }, 'Invite message…'),
        h('button', {
          className: 'small',
          title: key.status === 'revoked' ? 'Let this key work again' : 'Blocks this key immediately',
          onclick: () => void patch(key, { revoked: key.status !== 'revoked' }),
        }, key.status === 'revoked' ? 'Un-revoke' : 'Revoke'),
        key.role === 'speaker' && h('button', { className: 'small', title: 'New link for selected sentences only', onclick: () => void act(() => rerecordPanel(key, extra)) }, 'Re-record…'),
      ),
    );
    return [row, h('tr', { className: 'extra' }, invite), h('tr', { className: 'extra' }, extra)];
  });
  return [
    panel('Create speaker keys', 'mint',
      h('p', { className: 'subtitle' }, 'A speaker key lets one person record the sentences. Listener keys (for the listening test) are created on the Listening tab.'),
      createKeyForm()),
    panel('All keys', 'sky',
      glossary([
        ['Speaker key / Listener key', 'A speaker key is for recording read speech. A listener key is for the two-choice listening test.'],
        ['List and order', 'Which sentence set the speaker reads (pilot or test) and in which of its 4 shuffled orders.'],
        ['Re-record…', 'A new link for only some sentences (a subset), such as flagged or rejected clips. It stays tied to the original speaker.'],
        ['Revoke / Un-revoke', 'Revoke blocks the key immediately, even mid-session. Un-revoke restores it.'],
        ['Status', 'not started: has not agreed to consent yet. in progress: unfinished, can be resumed. completed: finished, the key cannot be used again.'],
        ['Active now', 'Seen in the last 5 minutes. Reload to refresh.'],
        ['Flags', 'Recording warnings. Tap one to see what to do.'],
      ]),
      table(['Label', 'Key', 'Task', 'Status', 'Progress', 'Last activity', 'Flags', 'Notes', 'Actions'], rows,
        'No keys yet. Fill in the form above and click “Create speaker keys”.')),
  ];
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
  const groups = new Map<string, Stimulus[]>();
  for (const s of stimuli) {
    const name = `${s.list} list, order ${s.order_no}`;
    const group = groups.get(name);
    if (group) group.push(s);
    else groups.set(name, [s]);
  }
  return [
    panel('Import', 'yellow',
      h('p', { className: 'subtitle' }, 'Safe to repeat. Orders that people have already started are never changed.'),
      reimport),
    panel('Reading orders', 'sky',
      glossary([
        ['Stimuli', 'The sentences read aloud: one word placed in the same carrier sentence, “मैंने ___ फिर से कहा।”'],
        ['List', 'pilot (trial run) or test (main study).'],
        ['Order', 'One of 4 shuffled sequences of the same list, to avoid ordering bias.'],
        ['Type', 'target: a studied word. filler: an unrelated word. pseudo: a made-up word.'],
        ['Class and place', 'plain or aspirated (with a puff of air), and where in the mouth the consonant is made.'],
      ]),
      ...(groups.size
        ? [...groups].map(([name, rows]) =>
            h('details', {}, h('summary', {}, `${name} (${rows.length} sentences)`),
              table(['#', 'Item', 'Type', 'Class', 'Place', 'Sentence'], rows.map((s) =>
                h('tr', {}, ...[s.position, s.item, s.type, s.class, s.place, s.sentence].map((v) => h('td', {}, v)))))))
        : [h('p', { className: 'empty' }, 'No stimuli yet. Import data/reading_orders.csv with the button above to get started.')])),
  ];
}

function loginPage() {
  const card = panel('Admin sign in', 'rose',
    h('p', { className: 'subtitle' }, 'For the researcher. Participants use the key page instead.'),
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
    h('p', {}, h('a', { href: '/' }, '← Back to the key page')),
  );
  card.classList.add('narrow');
  show(card);
}

async function route() {
  const [name, arg = ''] = location.hash.slice(1).split('/');
  const page = PAGES[name] ?? PAGES.keys;
  try {
    const { consentReady } = await api<{ consentReady: boolean }>('/api/admin/me');
    const content = await page.render(arg);
    const current = name === 'session' ? 'sessions' : page === PAGES.keys ? 'keys' : name;
    show(
      h('nav', { className: 'tabs' },
        ...Object.entries(PAGES).filter(([, p]) => p.title).map(([id, p]) =>
          h('a', { href: `#${id}`, title: p.subtitle, 'aria-current': id === current ? 'page' : undefined }, p.title)),
        h('button', { className: 'small', onclick: () => void act(async () => { await api('/api/admin/logout', {}); loginPage(); }) }, 'Sign out'),
      ),
      ...(consentReady ? [] : [h('p', { className: 'warning' }, 'consent_form.md is empty or missing: participants cannot start.')]),
      h('h1', {}, page.title || 'Session'),
      h('p', { className: 'subtitle' }, page.subtitle),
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
