import type { KeyStatus } from '../shared/types.ts';
import { processingOn } from '../shared/types.ts';
import type { Db, KeyRow, RecordingRow, SessionRow } from './db.ts';

export function keyStatus(key: KeyRow, session: SessionRow | undefined): KeyStatus {
  if (key.revoked_at) return 'revoked';
  if (session?.completed_at) return 'completed';
  return session ? 'in progress' : 'not started';
}

export function sessionFlags(session: SessionRow, recordings: RecordingRow[]): string[] {
  const flags: string[] = [];
  if (session.track_settings.some(processingOn)) flags.push('processing on');
  if (session.track_settings.some((t) => t.contextRate !== 48000)) flags.push('not 48 kHz');
  if (session.track_settings.some((t) => t.trackSampleRate && t.trackSampleRate !== t.contextRate)) flags.push('resampled by browser');
  if (session.capture_method === 'scriptprocessor') flags.push('ScriptProcessor fallback');
  const flagged = recordings.filter((r) => r.status === 'flagged').length;
  if (flagged) flags.push(`${flagged} flagged clip${flagged > 1 ? 's' : ''}`);
  return flags;
}

/** Re-record keys point at the original key, which identifies the person. */
export const rootKeyId = (key: KeyRow) => key.parent_key_id ?? key.id;

export const audit = (db: Db, action: string, target: string, details: Record<string, unknown> = {}) =>
  db.insert('admin_audit_log', [{ action, target, details }]);
