import { inviteMessage, inviteName } from '../shared/invite.ts';
import type { AdminKey } from '../shared/types.ts';
import { act } from './admin-ui.ts';
import { h } from './dom.ts';

/** Keys whose invite editor is open. Survives redraws, so a newly created key shows its message at once. */
export const openInvites = new Set<string>();

export function inviteEditor(key: AdminKey): HTMLElement {
  const name = h('input', { value: inviteName(key.label), maxLength: 40 });
  const message = h('textarea', { rows: 10, 'aria-label': 'Invite message', value: inviteMessage(key, name.value) });
  name.addEventListener('input', () => (message.value = inviteMessage(key, name.value)));
  return h('div', { className: 'invite' },
    h('label', {}, "Friend's name ", name),
    message,
    h('button', {
      className: 'small',
      onclick: () => void act(async () => {
        await navigator.clipboard.writeText(message.value);
        return 'Copied invite message';
      }),
    }, 'Copy invite message'),
  );
}
