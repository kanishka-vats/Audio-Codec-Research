import type { ParticipantState } from '../shared/types.ts';
import { api, ApiError } from './api.ts';
import { announce, h, show } from './dom.ts';
import { runListener } from './listener.ts';
import { runSpeaker } from './speaker.ts';
import { panel, tip } from './ui.ts';

/** `/pilot` is the same key entry under its own name; the key decides the task. */
const pilotPage = location.pathname === '/pilot';

function landing(message = '') {
  const input = h('input', { name: 'key', className: 'key-input', 'aria-label': 'Your key', required: true, autocomplete: 'off', autocapitalize: 'characters', placeholder: 'XXXX-XXXX-XX' });
  const error = h('p', { className: 'error', role: 'alert' }, message);
  show(
    h('nav', { className: 'top' },
      pilotPage ? h('a', { href: '/' }, 'Home') : h('a', { href: '/pilot' }, 'Pilot test'),
      h('a', { href: '/admin' }, 'Researcher sign in')),
    panel(pilotPage ? 'Pilot test' : 'Hindi speech study', 'sky',
    pilotPage && h('p', { className: 'subtitle' }, 'The trial run of the study. It works the same way as the main one.'),
    h('p', {}, 'Enter the key the researcher sent you. / अपनी कुंजी लिखें।'),
    h('form', {
      onsubmit: async (event: Event) => {
        event.preventDefault();
        error.textContent = '';
        try {
          await api('/api/p/login', { key: input.value });
          await start(true);
        } catch (e) {
          error.textContent = (e as Error).message;
        }
      },
    }, input, error, h('button', { type: 'submit', className: 'primary' }, 'Continue')),
    tip('What is a key?', 'Your private code. It decides your task: a speaker key is for reading sentences aloud, a listener key is for a listening test. Please do not share it.'),
    ),
  );
}

function confirmLogin({ role, session }: ParticipantState) {
  if (session?.completionCode) return;
  if (session)
    return announce('✓ Your key is accepted. Welcome back: continue where you stopped.', 'आपकी कुंजी सही है। जहाँ रुके थे, वहीं से जारी रखें।');
  announce(
    `✓ Your key is accepted. Next you will read the consent form; ${role === 'speaker' ? 'nothing is recorded before you agree' : 'the test starts only after you agree'}.`,
    'आपकी कुंजी सही है। आगे सहमति पत्र पढ़ें।',
  );
}

async function start(justLoggedIn = false) {
  const state = await api<ParticipantState>('/api/p/state');
  if (justLoggedIn) confirmLogin(state);
  await (state.role === 'speaker' ? runSpeaker(state) : runListener(state));
}

async function boot() {
  const key = location.hash.slice(1);
  // The key travels in the fragment (never sent to the server in a URL) and is removed at once.
  if (location.pathname === '/k' || key) history.replaceState(null, '', '/');
  try {
    if (key) await api('/api/p/login', { key });
    await start(!!key);
  } catch (error) {
    landing(error instanceof ApiError && error.status === 401 && !key ? '' : (error as Error).message);
  }
}

// Opening another participant link in the same tab only changes the fragment.
addEventListener('hashchange', () => location.reload());
void boot();
