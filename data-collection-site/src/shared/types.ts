export type Role = 'speaker' | 'listener';
export type ListName = 'pilot' | 'test';
export type KeyStatus = 'not started' | 'in progress' | 'completed' | 'revoked';
export type ClipStatus = 'ok' | 'flagged' | 'rejected' | 'pending';
export type WordClass = 'plain' | 'aspirated';

export const LISTS: ListName[] = ['pilot', 'test'];
export const ROOM_TONE = 'ROOM_TONE';
/** Audio kept before Record and after Stop. */
export const PAD_MS = 300;
export const MAX_TAKE_MS = 8000;
export const ROOM_TONE_MS = 5000;
export const MAX_PLAYS = 2;

export const CONSENT_ITEMS = [
  { id: 'record', required: true, label: 'I agree to be recorded for this research.' },
  { id: 'train', required: true, label: 'I agree my recordings can be used to train and evaluate speech models.' },
  { id: 'listen', required: true, label: 'I agree my recordings can be played to other volunteers in a listening test.' },
  { id: 'release', required: false, label: 'I agree my recordings can be released in a public research dataset. (optional)' },
] as const;

/** Listeners are not recorded, so they get a single agreement below the same consent form. */
export const LISTENER_CONSENT_ITEMS = [
  { id: 'participate', required: true, label: 'I agree to take part in this listening test.' },
] as const;

export interface BackgroundField {
  id: string;
  label: string;
  required: boolean;
  options?: string[];
}

export const BACKGROUND_FIELDS: BackgroundField[] = [
  { id: 'native_languages', label: 'Native language(s)', required: true },
  { id: 'home_language', label: 'Language mostly spoken at home', required: true },
  { id: 'region', label: 'State / region where you grew up', required: true },
  { id: 'age_band', label: 'Age range', required: true, options: ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'] },
  { id: 'gender', label: 'Gender (optional)', required: false, options: ['female', 'male', 'non-binary', 'prefer not to say'] },
  { id: 'device_type', label: 'Device', required: true, options: ['phone', 'laptop', 'desktop'] },
  { id: 'microphone', label: 'Microphone', required: true, options: ['built-in', 'headset', 'earphones with mic'] },
];

export interface CaptureSettings {
  echoCancellation: boolean | string | null;
  noiseSuppression: boolean | null;
  autoGainControl: boolean | null;
  trackSampleRate: number | null;
  channelCount: number | null;
  deviceIdHash: string | null;
}

export function processingOn(s: CaptureSettings): boolean {
  return [s.echoCancellation, s.noiseSuppression, s.autoGainControl].some((v) => v !== false && v !== null);
}

export interface ConsentInfo {
  text: string;
  version: string;
}

export interface Sentence {
  position: number;
  item: string;
  sentence: string;
}

export interface AdminKey {
  id: string;
  key: string;
  link: string;
  role: Role;
  label: string;
  list: ListName | null;
  order: number | null;
  blockId: string | null;
  parentKeyId: string | null;
  items: string[] | null;
  notes: string;
  status: KeyStatus;
  done: number;
  total: number;
  lastActivity: string | null;
  /** Seen in the last few minutes and not finished or revoked. */
  activeNow: boolean;
  flags: string[];
  sessionId: string | null;
}

export interface AdminSession {
  id: string;
  keyId: string;
  role: Role;
  label: string;
  list: ListName | null;
  order: number | null;
  blockId: string | null;
  startedAt: string;
  completedAt: string | null;
  sampleRate: number | null;
  flags: string[];
  flaggedClips: number;
}

export interface AdminClip {
  id: string;
  item: string;
  position: number;
  sentence: string;
  url: string;
  sampleRate: number;
  durationMs: number;
  peakDbfs: number;
  takeCount: number;
  flags: string[];
  status: ClipStatus;
  note: string;
}

export interface AdminSessionDetail extends AdminSession {
  consent: Record<string, { agreed: boolean; at: string }>;
  consentVersion: string;
  background: Record<string, string> | null;
  clips: AdminClip[];
}

export interface Overview {
  completed: { list: ListName; orders: number[] }[];
  clips: number;
  flagged: number;
  rejected: number;
  sessionsBelow48k: number;
  sessionsProcessingOn: number;
}

export interface ListeningBlock {
  blockId: string;
  practice: number;
  trials: number;
  catches: number;
  listeners: number;
}

/** Everything a listener is told about a trial. */
export type ListeningStep =
  | { done: true; completionCode: string }
  | {
      done: false;
      trialId: string;
      practice: boolean;
      number: number;
      total: number;
      left: string;
      right: string;
      audioUrl: string;
    };

export interface ParticipantState {
  role: Role;
  consent: ConsentInfo | null;
  session: {
    id: string;
    backgroundDone: boolean;
    completionCode: string | null;
  } | null;
  speaker?: { sentences: Sentence[]; recorded: string[] };
}
