import { parseCsvTable } from './csv.ts';
import { LISTS, ROOM_TONE, type ListName } from './types.ts';

const COLUMNS = ['list', 'order', 'position', 'item', 'type', 'class', 'place', 'word', 'sentence'] as const;

export interface Stimulus {
  list: ListName;
  order_no: number;
  position: number;
  item: string;
  type: string;
  class: string;
  place: string;
  word: string;
  sentence: string;
}

/** Parses and validates reading_orders.csv. Throws one error listing every problem found. */
export function parseStimuli(text: string): Stimulus[] {
  const raw = parseCsvTable(text, COLUMNS);
  const errors: string[] = [];
  const rows: Stimulus[] = raw.map((r, i) => {
    const at = `row ${i + 1} (${r.list},${r.order},${r.position},${r.item})`;
    const order = Number(r.order);
    const position = Number(r.position);
    if (!LISTS.includes(r.list as ListName)) errors.push(`${at}: unknown list`);
    if (![1, 2, 3, 4].includes(order)) errors.push(`${at}: order must be 1-4`);
    if (!Number.isInteger(position) || position < 1) errors.push(`${at}: bad position`);
    // Item ids become storage file names.
    if (!/^[A-Za-z0-9]{1,16}$/.test(r.item) || r.item === ROOM_TONE) errors.push(`${at}: bad item id`);
    if (!['target', 'filler', 'pseudo'].includes(r.type)) errors.push(`${at}: unknown type`);
    if (!['', 'plain', 'aspirated'].includes(r.class)) errors.push(`${at}: unknown class`);
    if ((r.type === 'filler') !== (r.class === '')) errors.push(`${at}: class must be empty exactly for fillers`);
    if (!['', 'velar', 'retroflex', 'dental', 'labial'].includes(r.place)) errors.push(`${at}: unknown place`);
    if (!r.word || r.sentence !== `मैंने ${r.word} फिर से कहा।`) errors.push(`${at}: sentence is not the carrier sentence with its word`);
    return {
      list: r.list as ListName, order_no: order, position, item: r.item, type: r.type,
      class: r.class, place: r.place, word: r.word, sentence: r.sentence,
    };
  });

  const groups = Map.groupBy(rows, (r) => `${r.list},${r.order_no}`);
  const itemSets = new Map<string, string>();
  for (const list of LISTS) {
    for (let order = 1; order <= 4; order++) {
      const name = `${list},${order}`;
      const group = groups.get(name);
      if (!group) { errors.push(`(${name}): missing reading order`); continue; }
      const positions = group.map((r) => r.position).sort((a, b) => a - b);
      if (positions.some((p, i) => p !== i + 1)) errors.push(`(${name}): positions are not consecutive 1..${group.length}`);
      const items = new Set(group.map((r) => r.item));
      if (items.size !== group.length) errors.push(`(${name}): duplicate item`);
      for (const item of items) {
        const pair = /^(.*\d)([ab])$/.exec(item);
        if (pair && !items.has(pair[1] + (pair[2] === 'a' ? 'b' : 'a'))) errors.push(`(${name}): ${item} has no partner`);
      }
      // Every order of a list must present the same stimuli.
      const signature = group.map((r) => `${r.item}|${r.type}|${r.class}|${r.place}|${r.word}`).sort().join(';');
      const first = itemSets.get(list);
      if (first === undefined) itemSets.set(list, signature);
      else if (first !== signature) errors.push(`(${name}): items differ from the other ${list} orders`);
    }
  }
  if (errors.length) throw new Error(`Invalid stimulus file:\n${errors.join('\n')}`);
  return rows;
}
