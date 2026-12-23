import { h } from './dom.ts';

export interface Page {
  /** Empty for pages that are not in the navigation bar. */
  title: string;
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

export const table = (headings: string[], rows: Node[]) =>
  h('div', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ...headings.map((t) => h('th', {}, t)))), h('tbody', {}, ...rows)));

export const row = (cells: (Node | string | number | null)[]) => h('tr', {}, ...cells.map((v) => h('td', {}, v)));

export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '–');
