/** Presentation pieces shared by the participant and admin screens. No state, no requests. */
import { h, show } from './dom.ts';

export type Accent = 'sky' | 'rose' | 'coral' | 'yellow' | 'mint';
type Child = Parameters<typeof h>[2];

/** A card drawn as a small window: coloured title bar over a cream body. */
export function panel(title: string, accent: Accent, ...children: Child[]): HTMLElement {
  return h('section', { className: 'window' },
    h('header', { className: `bar ${accent}` }, h('h2', {}, title)),
    h('div', { className: 'body' }, ...children.flat()),
  );
}

/** A one-window participant screen. */
export function screen(title: string, accent: Accent, ...children: Child[]) {
  show(panel(title, accent, ...children));
}

/**
 * Tap-or-click help. A native <details>, so it works on phones and with a keyboard,
 * and it opens in the page flow, so scrolling tables cannot cut it off.
 */
export function tip(label: string, text: string, className = ''): HTMLElement {
  return h('details', { className: `tip ${className}` },
    h('summary', { title: text }, label),
    h('p', {}, text),
  );
}

const help = (label: string, text: string) => ({ label, text });
const PROCESSING = help('processing on',
  'The browser kept echo cancellation, noise suppression or auto gain on. This can erase the puff of air being studied: switch browser or device.');
const NOT_48K = help('not 48 kHz',
  'This device recorded at another sample rate. The site never converts it. If 48 kHz matters, switch device.');
const RESAMPLED = help('resampled by browser',
  'The microphone runs at another rate (often 44.1 kHz) and the browser converted it. If that matters, try another microphone or device.');

/** Keyed by both the session warnings and the per-clip flag ids the server sends. */
const FLAGS: Record<string, { label: string; text: string }> = {
  'processing on': PROCESSING,
  processing_on: PROCESSING,
  'not 48 kHz': NOT_48K,
  not_48k: NOT_48K,
  'resampled by browser': RESAMPLED,
  resampled: RESAMPLED,
  clipping: help('clipping', 'Too loud: the sound was cut off at the top. Re-take a little farther from the microphone; same device is fine.'),
  too_quiet: help('too quiet', 'Re-take closer to the microphone. If it keeps happening, try another microphone.'),
  too_short: help('too short', 'Less than 1 second between Record and Stop, so it was probably cut off. Just re-take.'),
  'ScriptProcessor fallback': help('ScriptProcessor fallback',
    'An older browser used the backup recording method. Listen for gaps; a newer browser is better.'),
};

export function flagTip(flag: string): HTMLElement {
  const known = FLAGS[flag]
    ?? (flag.includes('flagged clip') ? help(flag, 'Open the session and listen. Mark each clip ok or rejected, and use Re-record… for the bad ones.') : null);
  return known ? tip(known.label, known.text, 'flag') : h('span', {}, flag);
}

export const flagList = (flags: string[]): Child => (flags.length ? h('div', { className: 'flags' }, ...flags.map(flagTip)) : '–');
