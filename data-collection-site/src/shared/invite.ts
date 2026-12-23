/** The chat/SMS message the researcher sends with a participant key. Plain text, never more than 8 lines. */
import type { AdminKey } from './types.ts';

export type InviteKey = Pick<AdminKey, 'key' | 'link' | 'role' | 'list' | 'parentKeyId' | 'items'>;

/** The key label as a greeting name: re-record keys carry a suffix the friend should not see. */
export const inviteName = (label: string) => label.replace(/\s*\(re-record\)$/i, '');

export function inviteMessage(key: InviteKey, name: string): string {
  // A pasted line break in the name must not add lines.
  const friend = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  const entry = new URL(key.list === 'pilot' ? '/pilot' : '/', key.link).href;
  const count = key.items?.length ?? 0;
  const [ask, consent, task] =
    key.role === 'listener'
      ? [
          'Could you take a short listening test for my Hindi speech study? (under 5 minutes)',
          'Read the consent form and tick the one box agreeing to take part.',
          'Wear headphones, pick the word you hear in each clip, and finish until you see your completion code.',
        ]
      : [
          key.parentKeyId
            ? `Could you re-record ${count === 1 ? '1 sentence' : `${count} sentences`} for my Hindi speech study? (quiet room)`
            : 'Could you record some short Hindi sentences for my speech study? (about 5 minutes, quiet room)',
          'Read the consent form and tick the recording permissions (public dataset release is optional).',
          `Allow the microphone, read ${key.parentKeyId ? 'the sentences' : 'each sentence'} aloud, and finish until you see your completion code.`,
        ];
  return [
    friend ? `Hi ${friend}!` : 'Hi!',
    ask,
    `Open: ${key.link}`,
    `Or go to ${entry} and type this code: ${key.key}`,
    consent,
    task,
    'Thank you!',
  ].join('\n');
}
