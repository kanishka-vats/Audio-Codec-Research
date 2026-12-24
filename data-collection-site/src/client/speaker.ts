import { measure, takeFlags, TAKE_MESSAGES, type TakeFlag } from '../shared/audio-checks.ts';
import { MAX_TAKE_MS, ROOM_TONE, ROOM_TONE_MS, processingOn, type ParticipantState, type Sentence } from '../shared/types.ts';
import { encodeWav } from '../shared/wav.ts';
import { api, ApiError } from './api.ts';
import { h } from './dom.ts';
import { aboutScreen, consentScreen } from './forms.ts';
import { UploadQueue } from './queue.ts';
import { Recorder } from './recorder.ts';
import { screen, tip } from './ui.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Keeps the screen on where supported; the lock is dropped whenever the page is hidden. */
function keepAwake() {
  const request = () => {
    if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {});
  };
  document.addEventListener('visibilitychange', request);
  request();
}

interface Take {
  samples: Float32Array;
  sampleRate: number;
  url: string;
  peakDbfs: number;
  flags: TakeFlag[];
}

/** The session must record what the browser did, so keep trying while the network is down. */
async function reportCapture(body: object) {
  for (;;) {
    try {
      await api('/api/p/capture', body);
      return;
    } catch (error) {
      // The server answered and refused (revoked, completed): retrying cannot help.
      if (error instanceof ApiError && error.status < 500) return console.error(error);
      await sleep(3000);
    }
  }
}

/** Owns the microphone, the upload queue and the on-screen indicators. */
class Studio {
  recorder: Recorder | null = null;
  private meter = h('div', { className: 'meter-bar' });
  private uploads = h('p', { className: 'uploads' });
  readonly meterBox = h('div', { className: 'meter', 'aria-hidden': 'true' }, this.meter);
  private total: Set<string>;

  constructor(readonly queue: UploadQueue, recorded: Iterable<string>) {
    this.total = new Set(recorded);
    queue.onChange = () => this.updateUploads();
    addEventListener('beforeunload', (event) => {
      if (queue.items.size) event.preventDefault();
    });
    this.updateUploads();
  }

  get uploadStatus() {
    return this.uploads;
  }

  private updateUploads() {
    const pending = this.queue.items.size;
    this.uploads.textContent = `${this.total.size - pending} of ${this.total.size} uploaded${this.queue.problem ? ` · ${this.queue.problem}` : ''}`;
  }

  has(item: string) {
    return this.total.has(item);
  }

  /** Opens (or reopens) the microphone. Call from a tap. */
  async microphone(): Promise<Recorder> {
    if (this.recorder?.alive) return this.recorder;
    await this.recorder?.close();
    this.recorder = null;
    const recorder = await Recorder.open();
    recorder.onLevel = (peak) => {
      // -60 dBFS .. 0 dBFS across the bar.
      const level = Math.max(0, 1 + Math.log10(peak || 1e-9) / 3);
      this.meter.style.width = `${Math.round(level * 100)}%`;
      this.meter.classList.toggle('hot', peak >= 0.94);
    };
    this.recorder = recorder;
    void reportCapture({ settings: recorder.settings, contextRate: recorder.sampleRate, captureMethod: recorder.method });
    return recorder;
  }

  async save(item: string, take: Take, takeCount: number) {
    await this.queue.add({
      item, takeCount, capture: this.recorder!.settings, wav: encodeWav(take.samples, take.sampleRate),
    });
    this.total.add(item);
    this.updateUploads();
  }
}

function makeTake(samples: Float32Array, sampleRate: number, roomTone = false): Take {
  const metrics = measure(samples, sampleRate);
  return {
    samples, sampleRate, peakDbfs: metrics.peakDbfs, flags: takeFlags(metrics, roomTone),
    url: URL.createObjectURL(new Blob([encodeWav(samples, sampleRate)], { type: 'audio/wav' })),
  };
}

function micError(error: unknown): string {
  const name = (error as DOMException).name;
  if (name === 'NotAllowedError')
    return 'The microphone is blocked. Tap the lock or "aA" icon next to the address, allow Microphone, then reload the page. On iPhone also check Settings > Safari > Microphone. / माइक्रोफ़ोन की अनुमति दें और पेज दोबारा खोलें।';
  if (name === 'NotFoundError') return 'No microphone was found. Connect one and try again.';
  if (name === 'NotReadableError') return 'Another app is using the microphone. Close it and try again.';
  return (error as Error).message || 'Could not open the microphone.';
}

function welcome(): Promise<void> {
  return new Promise((resolve) => {
    screen('Welcome / स्वागत है', 'sky',
      h('p', {}, 'You will read short Hindi sentences aloud, one at a time. It takes about 4 minutes. Please use a quiet room.'),
      h('p', { lang: 'hi' }, 'आप हिंदी के छोटे वाक्य एक-एक करके ज़ोर से पढ़ेंगे। लगभग 4 मिनट लगेंगे। कृपया किसी शांत कमरे में बैठें।'),
      h('button', { className: 'primary', onclick: () => resolve() }, 'Start / शुरू करें'),
    );
  });
}

function settingsReport(recorder: Recorder): HTMLElement {
  const s = recorder.settings;
  const value = (v: unknown) => (v === null ? 'not reported' : v === true ? 'on' : v === false ? 'off' : String(v));
  const rows: [string, string][] = [
    ['Echo cancellation', value(s.echoCancellation)],
    ['Noise suppression', value(s.noiseSuppression)],
    ['Automatic gain', value(s.autoGainControl)],
    ['Recording rate', `${recorder.sampleRate} Hz`],
    ['Microphone rate', s.trackSampleRate ? `${s.trackSampleRate} Hz` : 'not reported'],
  ];
  return h('div', {},
    processingOn(s) && h('p', { className: 'warning' },
      'Warning: your browser would not turn off all audio processing. You can continue, but please try another browser or device if you can.'),
    recorder.sampleRate !== 48000 && h('p', { className: 'warning' }, `This device records at ${recorder.sampleRate} Hz, not 48000 Hz. You can continue.`),
    h('table', {}, ...rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', { className: 'mono' }, v)))),
    tip('What are these?', 'Settings your browser applied. The first three should be "off" or "not reported": they change the sound. 48000 Hz is the preferred recording rate.'),
  );
}

function micCheck(studio: Studio): Promise<void> {
  return new Promise((resolve) => {
    const status = h('p', { className: 'status', role: 'status' });
    const result = h('div', { className: 'stack' });
    const button = h('button', { className: 'primary' }, '● Record 3 seconds');
    button.onclick = async () => {
      button.disabled = true;
      result.replaceChildren();
      try {
        const recorder = await studio.microphone();
        status.textContent = 'Say "नमस्ते" now…';
        await recorder.start();
        await sleep(3000);
        const take = makeTake(await recorder.stop(), recorder.sampleRate, true);
        const quiet = takeFlags(measure(take.samples, take.sampleRate), false).includes('too_quiet');
        status.textContent = take.flags.includes('clipping') ? TAKE_MESSAGES.clipping : quiet ? TAKE_MESSAGES.too_quiet : 'Sounds good. Play it back to check.';
        result.replaceChildren(
          h('audio', { controls: true, src: take.url }),
          settingsReport(recorder),
          h('button', { className: 'primary', onclick: () => resolve() }, 'Continue →'),
        );
        button.textContent = 'Try again';
      } catch (error) {
        status.textContent = micError(error);
      }
      button.disabled = false;
    };
    screen('Microphone check', 'yellow',
      h('p', {}, 'Allow the microphone, then say ', h('span', { lang: 'hi', className: 'hindi' }, 'नमस्ते'), '.'),
      studio.meterBox, button, status, result,
    );
  });
}

function roomTone(studio: Studio): Promise<void> {
  return new Promise((resolve) => {
    const status = h('p', { className: 'status', role: 'status' });
    const button = h('button', { className: 'primary' }, 'Start 5 seconds of silence');
    button.onclick = async () => {
      button.disabled = true;
      try {
        const recorder = await studio.microphone();
        status.textContent = 'Please stay silent… / कृपया चुप रहें…';
        // Keep the tap itself out of the 300 ms pre-roll.
        await sleep(600);
        await recorder.start();
        await sleep(ROOM_TONE_MS);
        const take = makeTake(await recorder.stop(), recorder.sampleRate, true);
        await studio.save(ROOM_TONE, take, 1);
        URL.revokeObjectURL(take.url);
        resolve();
      } catch (error) {
        status.textContent = micError(error);
        button.disabled = false;
      }
    };
    screen('Room sound', 'yellow', h('p', {}, 'Please stay silent for 5 seconds. / 5 सेकंड तक चुप रहें।'),
      h('p', { className: 'subtitle' }, 'This captures the background noise of your room.'), studio.meterBox, button, status);
  });
}

function readSentence(studio: Studio, sessionId: string, sentence: Sentence, index: number, total: number): Promise<void> {
  return new Promise((resolve) => {
    const takeKey = `takes:${sessionId}:${sentence.item}`;
    let takeCount = Number(localStorage.getItem(takeKey) ?? 0);
    let take: Take | null = null;
    let phase: 'ready' | 'recording' | 'busy' | 'review' = 'ready';
    let confirms = 0;
    let autoStop: ReturnType<typeof setTimeout> | undefined;
    const player = new Audio();
    const status = h('p', { className: 'status', role: 'status' });
    const record = h('button', { className: 'record', onclick: () => void startTake() }, '● Record');
    const stop = h('button', { onclick: () => void stopTake() }, '■ Stop');
    const play = h('button', { onclick: () => void player.play() }, '▶ Play');
    const redo = h('button', { onclick: () => discard() }, '↺ Redo');
    const next = h('button', { className: 'primary', onclick: () => void keep() }, '→ Next');

    const render = () => {
      record.disabled = phase !== 'ready';
      stop.disabled = phase !== 'recording';
      play.disabled = redo.disabled = next.disabled = phase !== 'review';
      next.textContent = !take?.flags.length ? '→ Next' : confirms ? 'Yes, keep this take' : 'Keep anyway';
    };

    const discard = () => {
      if (take) URL.revokeObjectURL(take.url);
      take = null;
      confirms = 0;
      phase = 'ready';
      status.textContent = '';
      render();
    };

    async function startTake() {
      phase = 'busy';
      render();
      try {
        const recorder = await studio.microphone();
        await recorder.start();
        phase = 'recording';
        status.textContent = 'Recording…';
        autoStop = setTimeout(() => void stopTake(), MAX_TAKE_MS);
      } catch (error) {
        phase = 'ready';
        status.textContent = micError(error);
      }
      render();
    }

    async function stopTake() {
      if (phase !== 'recording') return;
      clearTimeout(autoStop);
      phase = 'busy';
      render();
      try {
        const recorder = studio.recorder!;
        take = makeTake(await recorder.stop(), recorder.sampleRate);
        localStorage.setItem(takeKey, String(++takeCount));
        player.src = take.url;
        phase = 'review';
        status.textContent = take.flags.length ? take.flags.map((f) => TAKE_MESSAGES[f]).join(' ') : 'Good. Tap Next, or listen first.';
      } catch (error) {
        phase = 'ready';
        status.textContent = (error as Error).message;
      }
      render();
    }

    async function keep() {
      if (!take) return;
      if (take.flags.length && confirms++ === 0) {
        status.textContent = 'This take has a problem. Redo is better. Tap again only if you are sure.';
        render();
        return;
      }
      phase = 'busy';
      render();
      try {
        await studio.save(sentence.item, take, takeCount);
      } catch (error) {
        phase = 'review';
        status.textContent = `Could not save on this device: ${(error as Error).message}`;
        render();
        return;
      }
      player.pause();
      URL.revokeObjectURL(take.url);
      resolve();
    }

    render();
    screen('Read aloud', 'coral',
      h('p', { className: 'counter' }, `Sentence ${index} of ${total}`),
      h('progress', { max: total, value: index - 1 }),
      h('p', { className: 'sentence', lang: 'hi' }, sentence.sentence),
      h('p', { className: 'hint' }, 'Read naturally, at your normal speed. Don\'t over-pronounce.'),
      studio.meterBox,
      h('div', { className: 'controls' }, record, stop, play, redo, next),
      h('p', { className: 'hint' }, 'Record → read → Stop → Next. Play lets you listen; Redo records it again.'),
      status,
      studio.uploadStatus,
    );
  });
}

function doneScreen(code: string) {
  screen('Thank you! / धन्यवाद!', 'mint',
    h('p', {}, 'Your recordings are saved. You can close this page.'),
    h('p', {}, 'Completion code:'),
    h('p', { className: 'code' }, code),
  );
}

/** Waits for every queued clip to reach the server, then completes the session. */
async function finish(studio: Studio) {
  const note = h('p', {}, 'Please keep this page open while your recordings upload.');
  screen('Uploading…', 'sky', note, studio.uploadStatus);
  for (;;) {
    while (studio.queue.items.size) await sleep(300);
    try {
      const { completionCode } = await api<{ completionCode: string }>('/api/p/complete', {});
      return doneScreen(completionCode);
    } catch (error) {
      // The server lacks a clip this device thought was saved: reload to record it again.
      if (error instanceof ApiError && error.status === 409) return location.reload();
      if (error instanceof ApiError) {
        note.textContent = error.message;
        return;
      }
      await sleep(3000);
    }
  }
}

export async function runSpeaker(state: ParticipantState) {
  if (state.session?.completionCode) return doneScreen(state.session.completionCode);
  if (!state.session) {
    await welcome();
    await consentScreen('speaker', state.consent);
    state = await api<ParticipantState>('/api/p/state');
  }
  const session = state.session!;
  if (!session.backgroundDone) await aboutScreen();

  const { sentences, recorded } = state.speaker!;
  const queue = await UploadQueue.open(session.id);
  const studio = new Studio(queue, [...recorded, ...queue.items]);
  const remaining = sentences.filter((s) => !studio.has(s.item));

  if (remaining.length || !studio.has(ROOM_TONE)) {
    keepAwake();
    await micCheck(studio);
    if (!studio.has(ROOM_TONE)) await roomTone(studio);
    for (const sentence of remaining) {
      await readSentence(studio, session.id, sentence, sentences.indexOf(sentence) + 1, sentences.length);
    }
    await studio.recorder?.close();
  }
  await finish(studio);
}
