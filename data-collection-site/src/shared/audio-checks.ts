import { PAD_MS } from './types.ts';

export const CLIP_DBFS = -0.5;
export const QUIET_DBFS = -30;
export const MIN_TAKE_MS = 1000;

export interface Metrics {
  peakDbfs: number;
  rmsDbfs: number;
  durationMs: number;
}

export type TakeFlag = 'clipping' | 'too_quiet' | 'too_short';

export const TAKE_MESSAGES: Record<TakeFlag, string> = {
  clipping: 'Too loud, please move a little further from the microphone and try again.',
  too_quiet: 'Too quiet, please move closer.',
  too_short: 'That seemed cut off, please try again.',
};

/** Digital silence is reported as -120 so it stays a finite number in JSON and SQL. */
const dbfs = (amplitude: number) => (amplitude > 0 ? Math.max(-120, 20 * Math.log10(amplitude)) : -120);

export function measure(samples: Float32Array, sampleRate: number): Metrics {
  let peak = 0;
  let sum = 0;
  for (const s of samples) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sum += s * s;
  }
  return {
    peakDbfs: dbfs(peak),
    rmsDbfs: dbfs(samples.length ? Math.sqrt(sum / samples.length) : 0),
    durationMs: Math.round((samples.length / sampleRate) * 1000),
  };
}

/**
 * `durationMs` includes the padding before Record and after Stop, so "too short"
 * is judged on what lies between the button presses. Room tone is meant to be quiet.
 */
export function takeFlags(m: Metrics, roomTone: boolean): TakeFlag[] {
  const flags: TakeFlag[] = [];
  if (m.peakDbfs >= CLIP_DBFS) flags.push('clipping');
  if (!roomTone && m.peakDbfs < QUIET_DBFS) flags.push('too_quiet');
  if (!roomTone && m.durationMs - 2 * PAD_MS < MIN_TAKE_MS) flags.push('too_short');
  return flags;
}
