import type { CaptureSettings, ClipStatus, ListName, Role, WordClass } from '../shared/types.ts';
import type { Stimulus } from '../shared/stimuli.ts';

export interface KeyRow {
  id: string;
  key: string;
  role: Role;
  label: string;
  list: ListName | null;
  order_no: number | null;
  block_id: string | null;
  self_speaker_key_id: string | null;
  parent_key_id: string | null;
  items_subset: string[] | null;
  notes: string;
  created_at: string;
  revoked_at: string | null;
}

export interface CaptureRecord extends CaptureSettings {
  contextRate: number;
  captureMethod: 'audioworklet' | 'scriptprocessor';
  userAgent: string;
  at: string;
}

export interface SessionRow {
  id: string;
  key_id: string;
  role: Role;
  started_at: string;
  completed_at: string | null;
  last_seen_at: string;
  user_agent: string;
  track_settings: CaptureRecord[];
  audio_context_rate: number | null;
  capture_method: string | null;
  consent: { answers: Record<string, { agreed: boolean; at: string }>; text: string };
  consent_version: string;
  background: Record<string, string> | null;
  completion_code: string | null;
}

export interface RecordingRow {
  id: string;
  session_id: string;
  item: string;
  position: number;
  take_count: number;
  storage_path: string;
  sample_rate: number;
  bit_depth: number;
  duration_ms: number;
  peak_dbfs: number;
  rms_dbfs: number;
  flags: string[];
  status: ClipStatus;
  admin_note: string;
  uploaded_at: string;
}

export interface TrialRow {
  id: string;
  block_id: string;
  trial_no: number;
  audio_path: string;
  option_plain: string;
  option_aspirated: string;
  correct_class: WordClass;
  is_practice: boolean;
  is_catch: boolean;
  condition: string;
  source_speaker_key_id: string | null;
  source_item: string;
}

export interface ResponseRow {
  id: string;
  session_id: string;
  trial_id: string;
  chosen_class: WordClass;
  is_correct: boolean;
  rt_ms: number;
  n_plays: number;
  left_option: WordClass;
  answered_at: string;
}

export interface Tables {
  stimuli: Stimulus & { id: string };
  participant_keys: KeyRow;
  sessions: SessionRow;
  recordings: RecordingRow;
  listening_trials: TrialRow;
  listening_responses: ResponseRow;
  admin_audit_log: { id: string; action: string; target: string; details: unknown; created_at: string };
}

/** Equality filters; an array means "one of". */
export type Filter<T> = { [K in keyof T]?: T[K] extends string | number | boolean | null ? T[K] | T[K][] : never };

export class ConflictError extends Error {}

export interface Db {
  select<N extends keyof Tables>(table: N, filter?: Filter<Tables[N]>): Promise<Tables[N][]>;
  /** Throws ConflictError on a unique violation. Missing columns get database defaults. */
  insert<N extends keyof Tables>(table: N, rows: Partial<Tables[N]>[]): Promise<Tables[N][]>;
  update<N extends keyof Tables>(table: N, filter: Filter<Tables[N]>, patch: Partial<Tables[N]>): Promise<Tables[N][]>;
  delete<N extends keyof Tables>(table: N, filter: Filter<Tables[N]>): Promise<void>;
}

export interface Files {
  /** Short-lived URL that accepts a PUT of exactly this path. */
  signedUploadUrl(path: string): Promise<string>;
  signedUrl(path: string, seconds: number): Promise<string>;
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}
