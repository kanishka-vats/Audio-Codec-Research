# Testing

## Automated (`bun test`)
WAV encoder, take checks, key generator (10,000 keys), order rotation, stimulus validation (real file and broken copies), API authorization, session flow, secrets and MediaRecorder absent from the bundle.

## Phase 1 results, 2026-12-23
`bun test`: 23 pass. Browser run: installed Chrome, headless, fake microphone, in-memory backend.

| Check | Result |
|---|---|
| Import: 8 reading orders, pilot 28 / test 32 | pass (test) |
| Admin login, create keys, rotation, re-record panel | pass |
| Consent > about > mic check > room tone > 28 sentences > completion code | pass |
| Processing flags stored and reported | pass (all off; fake mic at 44.1 kHz correctly reported as resampled) |
| Reload mid-session resumes at the right sentence | pass |
| Storage unreachable for 3 sentences, reload, restore | pass: 1 of 4 while blocked, 4 of 4 after |
| Completed / revoked keys refused | pass (test) |
| Live Supabase | see below |

## Phase 2 results, 2026-12-23
`bun test`: 27 pass (review, re-record, overview, CSVs, zip contents, export auth). Browser (installed Chrome, in-memory backend): session list and detail, waveform, playback, status change, overview: pass. 

## Live Supabase smoke test, 2026-12-23
Migration `init` applied through the Supabase MCP with the researcher's approval: 7 tables with RLS and no policies, private bucket `audio`. Against the live project (installed Chrome, test consent fixture): import of 240 stimulus rows, re-import unchanged, key creation, signed uploads of 3 clips, server-side WAV parsing, reload, signed playback URL, session zip, clip CSV, revoke, listening manifest import, `scripts/download_all.ts` (second run skips existing files): pass.

## Production check, 2026-12-23
https://hindi-speech-study.vercel.app: pages and assets served, admin login, stimulus re-import (240 rows, unchanged), no console errors. **Not tested there:** participant recording, uploads and zip export (the consent form is empty).

## Phase 3 results, 2026-12-23
`bun test`: 31 pass (self-exclusion, nothing about condition or answer in listener responses, stripped audio metadata, one answer per trial, manifest rejection, export). Browser (installed Chrome at 390x740 with touch emulation): import of dummy audio through the admin page, listener key, consent, headphone check, 3 practice and 2 test trials, completion, export: pass. **A real phone has not been tried.**

## Manual device checklist (needs real devices and HTTPS)
| Check | Android Chrome | iOS Safari | Desktop Chrome | Desktop Firefox |
|---|---|---|---|---|
| Mic permission and denial message | not tested | not tested | not tested | not tested |
| Settings table shows processing off | not tested | not tested | not tested | not tested |
| Playback sounds clean, start not cut | not tested | not tested | not tested | not tested |
| Screen stays awake | not tested | not tested | not tested | not tested |
| Lock screen or switch app, then continue | not tested | not tested | not tested | not tested |
| Full session under 5 minutes | not tested | not tested | not tested | not tested |
