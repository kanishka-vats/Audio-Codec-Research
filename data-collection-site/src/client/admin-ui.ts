import { h } from './dom.ts';

export interface Page {
  /** Empty for pages that are not in the navigation bar. */
  title: string;
  subtitle: string;
  render: (arg: string) => Promise<Node[]>;
}

export const flash = h('p', { className: 'status', role: 'status' });

/** Runs an admin action and reports its outcome. */
export async function act(action: () => Promise<string | void>) {
  flash.textContent = '';
  try {
    flash.textContent = (await action()) ?? '';
  } catch (error) {
    flash.textContent = (error as Error).message;
  }
}

export const select = (name: string, options: (string | [string, string])[]) =>
  h('select', { name }, ...options.map((o) => (typeof o === 'string' ? h('option', { value: o }, o) : h('option', { value: o[0] }, o[1]))));

/** A labelled form control with optional help underneath (outside the label, so it is not read as its name). */
export const field = (label: string, control: HTMLElement, help?: HTMLElement) =>
  h('div', { className: 'field' }, h('label', {}, label, control), help);

/** `empty` replaces the table when there are no rows, and says what to do next. */
export const table = (headings: string[], rows: Node[], empty = 'Nothing here yet.') =>
  rows.length
    ? h('div', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ...headings.map((t) => h('th', {}, t)))), h('tbody', {}, ...rows)))
    : h('p', { className: 'empty' }, empty);

export const row = (cells: (Node | string | number | null)[]) => h('tr', {}, ...cells.map((v) => h('td', {}, v)));

export const mono = (text: string | number) => h('span', { className: 'mono' }, text);

export const glossary = (terms: [string, string][]) =>
  h('details', { className: 'glossary' },
    h('summary', {}, 'What do these words mean?'),
    h('dl', {}, ...terms.flatMap(([term, meaning]) => [h('dt', {}, term), h('dd', {}, meaning)])),
  );

export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '–');
