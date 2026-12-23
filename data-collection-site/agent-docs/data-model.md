# Data model

SQL: `supabase/migrations/0001_init.sql`. Every table has a uuid `id` and RLS enabled with no policies.

| Table | Columns (besides `id`) | Notes |
|---|---|---|
| `stimuli` | list, order_no, position, item, type, class, place, word, sentence | unique (list, order_no, position) and (list, order_no, item) |
| `participant_keys` | key, role, label, list, order_no, block_id, self_speaker_key_id, parent_key_id, items_subset, notes, created_at, revoked_at | `key` stored without dashes. Re-record keys point at the original through `parent_key_id`. Status is derived, not stored |
| `sessions` | key_id (unique), role, started_at, completed_at, last_seen_at, user_agent, track_settings, audio_context_rate, capture_method, consent, consent_version, background, completion_code | `track_settings`: one entry per microphone opening (last 20). `consent`: `{answers: {id: {agreed, at}}, text}` |
| `recordings` | session_id, item, position, take_count, storage_path, sample_rate, bit_depth, duration_ms, peak_dbfs, rms_dbfs, flags, status, admin_note, uploaded_at | unique (session_id, item): the one official take. Audio values are measured by the server from the stored file |
| `listening_trials` | block_id, trial_no, audio_path, option_plain, option_aspirated, correct_class, is_practice, is_catch, condition, source_speaker_key_id, source_item | unique (block_id, trial_no) |
| `listening_responses` | session_id, trial_id, chosen_class, is_correct, rt_ms, n_plays, left_option, answered_at | unique (session_id, trial_id) |
| `admin_audit_log` | action, target, details, created_at | admin changes |

## Clip flags
`clipping`, `too_quiet`, `too_short`, `processing_on` (these set status `flagged`); `not_48k`, `resampled` (information only).

## Storage (private bucket `audio`)
`recordings/{list}/{session_id}/{position:02d}_{item}.wav`, room tone is `00_ROOM_TONE.wav`.

## Listening manifest
CSV columns, in order: `block_id, trial_no, audio_file, option_plain, option_aspirated, correct_class, is_practice, is_catch, condition, source_speaker_key_id, source_item`. Upload it with the WAV files it names.
- `trial_no` is unique within a block; each block has exactly 3 practice trials (shown first) and at least one test trial.
- `correct_class`: `plain` or `aspirated`. `is_practice`, `is_catch`: `true`/`false`/`1`/`0`.
- `source_speaker_key_id`: `speaker_key_id` from the clip CSV (re-record key ids are mapped to the original), or empty for audio that is nobody's recording.

Audio is rewritten with only `fmt` and `data` chunks (samples untouched) to `listening/{random uuid}.wav`. Re-importing a block replaces its trials if no listener has started it; old audio files stay in storage.

## Stimulus import
Admin > Stimuli reads `../data/reading_orders.csv`. It rejects the whole file unless: header matches; all 8 (list, order) groups exist; positions are 1..N; no duplicate item; each `a` has its `b`; all orders of a list hold the same items; every sentence is the carrier sentence with its word. It also refuses if a reading order that has a session would change.
