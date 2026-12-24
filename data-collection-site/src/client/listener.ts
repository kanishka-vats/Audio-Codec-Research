import { MAX_PLAYS, type ListeningStep, type ParticipantState } from '../shared/types.ts';
import { encodeWav } from '../shared/wav.ts';
import { api, ApiError } from './api.ts';
import { h, show } from './dom.ts';
import { aboutScreen, consentScreen } from './forms.ts';
import { panel, screen } from './ui.ts';

type Trial = Extract<ListeningStep, { done: false }>;

function welcome(): Promise<void> {
  return new Promise((resolve) => {
    screen('Welcome / स्वागत है', 'sky',
      h('p', {}, 'You will hear short recordings and choose which of two words you heard. It takes under 5 minutes. Please use headphones in a quiet room.'),
      h('p', { lang: 'hi' }, 'आप छोटी रिकॉर्डिंग सुनेंगे और बताएँगे कि दो में से कौन सा शब्द सुना। कृपया हेडफ़ोन लगाएँ।'),
      h('button', { className: 'primary', onclick: () => resolve() }, 'Start / शुरू करें'),
    );
  });
}

function volumeCheck(): Promise<void> {
  // Three soft tones, generated here so the check reveals nothing about the study audio.
  const rate = 48000;
  const tone = Float32Array.from({ length: rate * 2 }, (_, i) => {
    const t = i / rate;
    return t % 0.7 < 0.45 ? 0.2 * Math.sin(2 * Math.PI * [440, 660, 550][Math.floor(t / 0.7)] * t) : 0;
  });
  const sample = new Audio(URL.createObjectURL(new Blob([encodeWav(tone, rate)], { type: 'audio/wav' })));
  return new Promise((resolve) => {
    const next = h('button', { className: 'primary', disabled: true, onclick: () => resolve() }, 'I can hear it clearly →');
    screen('Headphone check', 'yellow',
      h('p', {}, 'Put on your headphones. Play the sample and set a comfortable volume.'),
      h('button', { onclick: () => void sample.play().then(() => { next.disabled = false; }) }, '▶ Play sample'),
      next,
    );
  });
}

/** Shows one trial and resolves once its answer is stored. */
async function runTrial(trial: Trial): Promise<void> {
  const response = await fetch(trial.audioUrl);
  if (!response.ok) throw new Error('Could not load the audio');
  const url = URL.createObjectURL(await response.blob());
  const player = new Audio(url);
  // Kept across reloads so a reload does not give extra plays.
  const playsKey = `plays:${trial.trialId}`;
  const endKey = `heard:${trial.trialId}`;
  let plays = Number(localStorage.getItem(playsKey) ?? 0);
  let heardAt = Number(localStorage.getItem(endKey) ?? 0);
  if (plays >= MAX_PLAYS && !heardAt) heardAt = Date.now();

  return new Promise((resolve) => {
    const status = h('p', { className: 'status', role: 'status' });
    const play = h('button', { className: 'primary' }, '▶ Play');
    const choices = (['left', 'right'] as const).map((side) => h('button', { lang: 'hi', onclick: () => void answer(side) }, trial[side]));
    let playing = false;
    let sending = false;
    const render = () => {
      play.disabled = playing || sending || plays >= MAX_PLAYS;
      for (const b of choices) b.disabled = sending || !heardAt;
    };
    const finish = () => {
      player.pause();
      URL.revokeObjectURL(url);
      localStorage.removeItem(playsKey);
      localStorage.removeItem(endKey);
      resolve();
    };
    play.onclick = async () => {
      playing = true;
      render();
      try {
        player.currentTime = 0;
        await player.play();
        localStorage.setItem(playsKey, String(++plays));
      } catch {
        playing = false;
        status.textContent = 'Could not play. Tap Play again.';
      }
      render();
    };
    player.onended = () => {
      playing = false;
      if (!heardAt) localStorage.setItem(endKey, String((heardAt = Date.now())));
      render();
    };

    let chosen: { choice: 'left' | 'right'; rtMs: number } | null = null;
    async function answer(choice: 'left' | 'right') {
      // A retry after a network error keeps the time of the first tap.
      chosen = { choice, rtMs: chosen?.rtMs ?? Date.now() - heardAt };
      sending = true;
      status.textContent = '';
      render();
      try {
        const result = await api<{ correct?: boolean }>('/api/l/answer', { trialId: trial.trialId, nPlays: Math.max(1, plays), ...chosen });
        if (!trial.practice) return finish();
        status.textContent = result.correct ? '✓ Correct / सही' : '✗ Not quite / गलत';
        card.querySelector('.body')!.append(h('button', { className: 'primary', onclick: finish }, 'Next →'));
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) return finish();
        sending = false;
        status.textContent = `${(error as Error).message}. Tap your answer again.`;
        render();
      }
    }

    const card = panel(trial.practice ? 'Practice' : 'Listening test', trial.practice ? 'yellow' : 'sky',
      h('p', { className: 'counter' }, `${trial.practice ? 'Practice' : 'Trial'} ${trial.number} of ${trial.total}`),
      h('progress', { max: trial.total, value: trial.number - 1 }),
      play,
      h('p', {}, 'Which word did you hear? / आपने कौन सा शब्द सुना?'),
      h('div', { className: 'choices' }, ...choices),
      h('p', { className: 'hint' }, `Answers unlock after the clip finishes. You can play it ${MAX_PLAYS} times.${trial.practice ? ' Practice tells you if you were right.' : ''}`),
      status,
    );
    render();
    show(card);
  });
}

function doneScreen(code: string) {
  screen('Thank you! / धन्यवाद!', 'mint',
    h('p', {}, 'Your answers are saved. You can close this page.'),
    h('p', {}, 'Completion code:'),
    h('p', { className: 'code' }, code),
  );
}

export async function runListener(state: ParticipantState) {
  if (state.session?.completionCode) return doneScreen(state.session.completionCode);
  if (!state.session) {
    await welcome();
    await consentScreen('listener', state.consent);
    state = await api<ParticipantState>('/api/p/state');
  }
  if (!state.session!.backgroundDone) await aboutScreen();
  await volumeCheck();
  for (;;) {
    try {
      const step = await api<ListeningStep>('/api/l/trial');
      if (step.done) return doneScreen(step.completionCode);
      await runTrial(step);
    } catch (error) {
      await new Promise<void>((resolve) => {
        screen('Something went wrong', 'coral', h('p', { className: 'error' }, (error as Error).message), h('button', { className: 'primary', onclick: () => resolve() }, 'Try again'));
      });
    }
  }
}
