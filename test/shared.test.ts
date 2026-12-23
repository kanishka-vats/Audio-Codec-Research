import { describe, expect, test } from 'bun:test';
import { measure, takeFlags } from '../src/shared/audio-checks.ts';
import { formatKey, generateKey, nextOrder, normalizeKey } from '../src/shared/keys.ts';
import { parseStimuli } from '../src/shared/stimuli.ts';
import { encodeWav, parseWav, samples16 } from '../src/shared/wav.ts';
import { testConfig } from './memory-backend.ts';

const sine = (rate: number, seconds: number, amplitude: number) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / rate));

describe('WAV encoder', () => {
  test.each([48000, 44100])('header and round trip at %i Hz', (rate) => {
    const input = sine(rate, 1, 0.5);
    const bytes = new Uint8Array(encodeWav(input, rate));
    const view = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(bytes.length - 8);
    expect(view.getUint32(24, true)).toBe(rate);
    expect(view.getUint32(28, true)).toBe(rate * 2);
    expect(view.getUint32(40, true)).toBe(rate * 2);
    const wav = parseWav(bytes);
    expect(wav).toMatchObject({ sampleRate: rate, channels: 1, bitDepth: 16 });
    const output = samples16(wav);
    expect(output.length).toBe(input.length);
    expect(Math.max(...output.map((s, i) => Math.abs(s - input[i])))).toBeLessThanOrEqual(1 / 32768);
  });

  test('full scale does not wrap around', () => {
    const out = samples16(parseWav(new Uint8Array(encodeWav(new Float32Array([1, -1, 1.5]), 48000))));
    expect([...out]).toEqual([32767 / 32768, -1, 32767 / 32768]);
  });

  test('rejects truncated files', () => {
    const bytes = new Uint8Array(encodeWav(sine(48000, 1, 0.5), 48000));
    expect(() => parseWav(bytes.subarray(0, 1000))).toThrow('Truncated');
  });
});

describe('take checks', () => {
  const flags = (amplitude: number, seconds: number, roomTone = false) =>
    takeFlags(measure(sine(48000, seconds, amplitude), 48000), roomTone);

  test('thresholds', () => {
    expect(flags(0.3, 2)).toEqual([]);
    expect(flags(10 ** (-0.4 / 20), 2)).toEqual(['clipping']);
    expect(flags(10 ** (-0.7 / 20), 2)).toEqual([]);
    expect(flags(10 ** (-31 / 20), 2)).toEqual(['too_quiet']);
    // 1.5 s of audio is 0.9 s between the button presses once the 600 ms padding is removed.
    expect(flags(0.3, 1.5)).toEqual(['too_short']);
    expect(flags(0.001, 5, true)).toEqual([]);
  });

  test('digital silence stays finite', () => {
    expect(measure(new Float32Array(48000), 48000)).toEqual({ peakDbfs: -120, rmsDbfs: -120, durationMs: 1000 });
  });
});

describe('keys', () => {
  test('format, alphabet and uniqueness over 10,000 keys', () => {
    const keys = Array.from({ length: 10_000 }, generateKey);
    for (const key of keys) expect(key).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(new Set(keys).size).toBe(keys.length);
    expect(formatKey('K7QFM3XP2R')).toBe('K7QF-M3XP-2R');
    expect(normalizeKey(' k7qf-m3xp 2r ')).toBe('K7QFM3XP2R');
  });

  test('order rotation cycles and fills gaps', () => {
    const orders: number[] = [];
    for (let i = 0; i < 9; i++) orders.push(nextOrder(orders));
    expect(orders).toEqual([1, 2, 3, 4, 1, 2, 3, 4, 1]);
    expect(nextOrder([1, 1, 2, 4])).toBe(3);
  });
});

describe('stimulus CSV', async () => {
  const real = await Bun.file(testConfig.stimuliPath).text();
  const lines = real.trimEnd().split(/\r?\n/);

  test('accepts the real file', () => {
    const rows = parseStimuli(real);
    const sizes = [...Map.groupBy(rows, (r) => `${r.list},${r.order_no}`)].map(([name, g]) => `${name}:${g.length}`).sort();
    expect(sizes).toEqual([
      'pilot,1:28', 'pilot,2:28', 'pilot,3:28', 'pilot,4:28',
      'test,1:32', 'test,2:32', 'test,3:32', 'test,4:32',
    ]);
  });

  const row = (start: string) => lines.find((l) => l.startsWith(start))!;
  test.each([
    ['a missing position', () => lines.filter((l) => l !== row('test,1,5,')), 'not consecutive'],
    ['a duplicate item', () => lines.map((l) => (l === row('test,1,5,') ? row('test,1,4,').replace('test,1,4,', 'test,1,5,') : l)), 'duplicate item'],
    ['a missing partner', () => lines.filter((l) => !(l.startsWith('test,') && l.includes(',T01b,'))), 'has no partner'],
    ['a missing order', () => lines.filter((l) => !l.startsWith('pilot,3,')), '(pilot,3): missing'],
    ['a changed sentence', () => lines.map((l) => (l === row('test,2,1,') ? l.replace('कहा', 'कहाँ') : l)), 'carrier sentence'],
    ['a renamed column', () => [lines[0].replace('item', 'id'), ...lines.slice(1)], 'header'],
  ])('rejects %s', (_, broken, message) => {
    expect(() => parseStimuli(broken().join('\n'))).toThrow(message);
  });
});
