# Decisions

## 2026-12-23
- **Env var `SUPABASE_SECRET_KEY`** instead of `SUPABASE_SERVICE_ROLE_KEY`: it was already in `.env` under that name (Supabase's current secret key naming).
- **Consent text comes only from `consent_form.md`.** The file was empty when the site was built, so the site blocks participation rather than use invented text. Each session stores the text it agreed to and its hash.
- **Listeners get one "I agree to take part" box** under the same form: the recording permissions do not apply to them.
- **Server measures audio** (rate, duration, peak, RMS, quality flags) from the stored file, not from browser claims.
- **`resampled` flag added.** A context at 48 kHz over a 44.1 kHz microphone is resampled by the browser without saying so.
- **"Too short" excludes padding**: judged on the time between Record and Stop.
- **Order rotation picks the least used order** (lowest first) among non-revoked original keys. Same as 1,2,3,4 in normal use, and it rebalances after overrides or revocations.
- **Key status is derived** from the session and `revoked_at`, so it cannot drift.
- **The browser receives the whole sentence list** but shows one at a time, so recording continues without a network.
- **Client code avoids ES2024 helpers** (`Promise.withResolvers`, `Map.groupBy`), missing on older iOS Safari.
- **Room tone and mic check** are not rejected for being quiet.
- **Play limit is enforced in the browser** (kept in `localStorage`); the server only checks that the reported count is 1 or 2. A determined listener could bypass it.
- **Reaction time** runs from the end of the first play to the first tap; answers are disabled until then.
- **Listeners are asked the same background questions as speakers**, including microphone, as the brief says.
- **Progress counts exclude practice trials.**
- **Vercel:** every request goes to one Bun function, so headers and auth are the same as locally. The build bundles the server into one file because Vercel's per-file TypeScript compile does not resolve `.ts` import paths.
- **Listening audio uploads one file per request** (Vercel caps request bodies at 4.5 MB). A rejected manifest leaves those files in storage.
- **Rate limits are per server instance.** On serverless there can be several, so the real limit can be higher than 5 per minute.
- **Admin password on the deployed site:** the researcher chose to keep the initial one.
- **Login awareness is an indicator, not an alert.** A webhook would need another secret and delivery handling on serverless, for a study run among friends. Login rows grow with each login (bounded per instance by the 20/min/IP limit) and the keys page reads them all.
- **Invite messages use only the label as the name.** Notes are private to the researcher.
- **Zip is streamed and uncompressed** (`fflate`): WAV barely compresses and only one clip is in memory at a time.
