import { describe, expect, test } from 'bun:test';
import { inviteMessage, inviteName, type InviteKey } from '../src/shared/invite.ts';

const base: InviteKey = {
  key: 'K7QF-M3XP-2R', link: 'https://study.example/k#K7QF-M3XP-2R', role: 'speaker', list: 'test', parentKeyId: null, items: null,
};
const variants: Record<string, InviteKey> = {
  speaker: base,
  pilot: { ...base, list: 'pilot' },
  rerecord: { ...base, parentKeyId: 'parent', items: ['T01a', 'T02b'] },
  listener: { ...base, role: 'listener', list: null },
};

describe('invite message', () => {
  test('every variant has 7-8 lines with the link and the code, even with a hostile name', () => {
    for (const key of Object.values(variants)) {
      for (const name of ['Asha', '', 'A\nB\r\nC\u2028D']) {
        const lines = inviteMessage(key, name).split(/\r\n|[\n\r\u2028]/);
        expect(lines.length).toBeGreaterThanOrEqual(7);
        expect(lines.length).toBeLessThanOrEqual(8);
        expect(lines).toContain(`Open: ${key.link}`);
        expect(lines.some((l) => l.endsWith(`type this code: ${key.key}`))).toBe(true);
      }
    }
  });

  test('a blank name falls back to a plain greeting', () => {
    expect(inviteMessage(base, '   ').split('\n')[0]).toBe('Hi!');
    expect(inviteMessage(base, ' Asha ').split('\n')[0]).toBe('Hi Asha!');
    expect(inviteName('Asha (re-record)')).toBe('Asha');
    expect(inviteName('(re-record)')).toBe('');
  });

  test('instructions match the task and its consent boxes', () => {
    expect(inviteMessage(variants.speaker, '')).toContain('recording permissions');
    expect(inviteMessage(variants.rerecord, '')).toContain('re-record 2 sentences');
    const listener = inviteMessage(variants.listener, '');
    expect(listener).toContain('one box');
    expect(listener).not.toMatch(/record|microphone/i);
  });

  test('pilot keys point typists to /pilot, others to the home page', () => {
    expect(inviteMessage(variants.pilot, '')).toContain('go to https://study.example/pilot and');
    expect(inviteMessage(variants.speaker, '')).toContain('go to https://study.example/ and');
  });
});
