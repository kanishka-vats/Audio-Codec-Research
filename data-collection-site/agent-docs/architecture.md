# Architecture

## Components
| Part | Location | Role |
|---|---|---|
| Server | `src/server/` (Bun + Hono) | All database and storage access, auth, validation |
| Client | `src/client/` (vanilla TypeScript) | Participant flows, recorder, upload queue, admin UI |
| Shared | `src/shared/` | WAV, audio checks, CSV, stimulus validation, key format |
| Data | Supabase Postgres + private bucket `audio` | RLS on, no policies: only the server's secret key can read or write |

Locally the client is bundled in memory by `Bun.build` when the server starts (`src/server/bundle.ts`). On Vercel, `scripts/build.ts` writes the client to `dist/` and the server to `dist-server/`; `api/index.js` runs it, and `vercel.json` rewrites every request there.

The server reaches data only through the `Db` and `Files` interfaces (`src/server/db.ts`). `supabase.ts` is the production implementation; `test/memory-backend.ts` is used by tests and the dev server.

## Secrets
`.env` only, read by `src/server/index.ts`. The browser never gets a Supabase key; it gets signed URLs for single storage paths.

## Sessions
Cookies (`adm`, `pt`) are httpOnly, Secure, SameSite=Strict, HMAC-signed with `SESSION_SECRET`, valid 12 h. The signed payload names its kind, so a participant token cannot act as admin. A participant request never names a session: it is derived from the cookie's key, and a revoked key fails on every request.

Participant links are `/k#KEY`. The fragment is not sent to the server; the page posts it to `/api/p/login` and removes it from the address bar.

Each successful participant login writes a `participant_login` row (target: key id) to `admin_audit_log`. The keys list takes the later of that and `sessions.last_seen_at` for "Last activity" / "Active now". It is pull-only: serverless instances hold no connection to the admin page.

## Upload flow
```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant T as Storage
  B->>B: WAV into IndexedDB
  B->>S: POST /api/p/uploads {item}
  S-->>B: signed URL (or "saved")
  B->>T: PUT WAV
  B->>S: POST /api/p/recordings {item, takeCount, capture}
  S->>T: read file, parse WAV, measure
  S-->>B: ok
  B->>B: delete from IndexedDB
```
## Listening
`GET /api/l/trial` returns only: trial id, practice flag, number, total, the two words in screen order and a 5-minute audio URL. `POST /api/l/answer` accepts only the first unanswered trial. Left/right is an HMAC of session and trial id, so it is random per listener and unchanged by a reload. Condition, correct answer and source never leave the server except through admin exports.

## Upload retries
Failures retry with backoff (1 s to 30 s) and when the browser comes back online. A session completes only when the server has every assigned item plus `ROOM_TONE`.
