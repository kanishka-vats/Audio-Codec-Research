/** No 0/O, 1/I/L. */
export const KEY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const KEY_LENGTH = 10;

export function randomCode(length: number): string {
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % KEY_ALPHABET.length);
  let out = '';
  const buf = new Uint8Array(length * 2);
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < limit && out.length < length) out += KEY_ALPHABET[byte % KEY_ALPHABET.length];
    }
  }
  return out;
}

export const generateKey = () => randomCode(KEY_LENGTH);

export const formatKey = (key: string) => `${key.slice(0, 4)}-${key.slice(4, 8)}-${key.slice(8)}`;

/** Accepts typed input with any case, dashes or spaces. */
export const normalizeKey = (input: string) => input.toUpperCase().replace(/[^0-9A-Z]/g, '');

/**
 * Next reading order given the orders of existing keys in a list: the least used one,
 * lowest first. With no overrides or revocations this cycles 1,2,3,4,1,…
 */
export function nextOrder(existing: number[]): number {
  const counts = [0, 0, 0, 0];
  for (const order of existing) counts[order - 1]++;
  return counts.indexOf(Math.min(...counts)) + 1;
}
