type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** `on*` props become listeners; other props are set as properties when the element has them. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value as EventListener);
    else if (name in el && name !== 'list') (el as unknown as Props)[name] = value;
    else el.setAttribute(name, String(value));
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

let notice: Node | null = null;

/** Puts a one-off status message above the next screen shown. */
export function announce(...lines: string[]) {
  notice = h('div', { className: 'notice', role: 'status' }, ...lines.map((line) => h('p', {}, line)));
}

export function show(...nodes: Node[]) {
  if (notice) nodes.unshift(notice);
  notice = null;
  document.querySelector('#app')!.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}
