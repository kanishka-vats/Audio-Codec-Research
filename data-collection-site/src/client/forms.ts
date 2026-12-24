import { BACKGROUND_FIELDS, CONSENT_ITEMS, LISTENER_CONSENT_ITEMS, type ConsentInfo, type Role } from '../shared/types.ts';
import { api } from './api.ts';
import { h } from './dom.ts';
import { screen } from './ui.ts';

/** Headings, bullet lists, paragraphs and **bold**: enough for a consent form. Text is never parsed as HTML. */
function markdown(text: string): HTMLElement {
  const inline = (line: string) => line.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? h('strong', {}, part) : part));
  const root = h('div', { className: 'consent-text' });
  for (const block of text.replaceAll('\r\n', '\n').split(/\n\s*\n/)) {
    let list: HTMLUListElement | null = null;
    let paragraph: HTMLParagraphElement | null = null;
    for (const line of block.split('\n')) {
      const heading = /^#{1,6}\s+(.*)/.exec(line);
      const bullet = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(line);
      if (heading) {
        root.append(h('h3', {}, ...inline(heading[1])));
        list = paragraph = null;
      } else if (bullet) {
        if (!list) root.append((list = h('ul')));
        list.append(h('li', {}, ...inline(bullet[1])));
        paragraph = null;
      } else if (line.trim()) {
        if (!paragraph) root.append((paragraph = h('p')));
        paragraph.append(...inline(line).map((n) => (typeof n === 'string' ? document.createTextNode(n) : n)), ' ');
        list = null;
      }
    }
  }
  return root;
}

/** Runs a form submission, showing any server error next to the button. */
function form(title: string, intro: string, submitLabel: string, content: Node[], submit: (data: FormData) => Promise<void>) {
  const error = h('p', { className: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', className: 'primary' }, submitLabel);
  screen(title, 'rose',
    h('p', { className: 'subtitle' }, intro),
    h('form', {
      onsubmit: async (event: Event) => {
        event.preventDefault();
        button.disabled = true;
        error.textContent = '';
        try {
          await submit(new FormData(event.target as HTMLFormElement));
        } catch (e) {
          error.textContent = (e as Error).message;
          button.disabled = false;
        }
      },
    }, ...content, error, button),
  );
}

export function consentScreen(role: Role, consent: ConsentInfo | null): Promise<void> {
  if (!consent) {
    screen('Not ready yet', 'yellow', h('p', {}, 'The consent form has not been set up. Please tell the researcher.'));
    return new Promise(() => {});
  }
  const items = role === 'speaker' ? CONSENT_ITEMS : LISTENER_CONSENT_ITEMS;
  return new Promise((resolve) => {
    form('Consent / सहमति', 'Please read, then tick the boxes. Boxes marked optional can stay empty.', 'I agree, continue', [
      markdown(consent.text),
      ...items.map((item) =>
        h('label', { className: 'check' }, h('input', { type: 'checkbox', name: item.id, required: item.required }), h('span', {}, item.label)),
      ),
    ], async (data) => {
      await api('/api/p/consent', { version: consent.version, answers: Object.fromEntries(items.map((i) => [i.id, data.has(i.id)])) });
      resolve();
    });
  });
}

export function aboutScreen(): Promise<void> {
  return new Promise((resolve) => {
    form('About you', 'Under 30 seconds. This helps explain differences in pronunciation.', 'Continue', BACKGROUND_FIELDS.map((field) =>
      h('label', { className: 'field' }, field.label,
        field.options
          ? h('select', { name: field.id, required: field.required },
              h('option', { value: '' }, 'Choose…'),
              ...field.options.map((o) => h('option', { value: o }, o)))
          : h('input', { name: field.id, required: field.required, maxLength: 200 }),
      ),
    ), async (data) => {
      await api('/api/p/background', Object.fromEntries(data));
      resolve();
    });
  });
}
