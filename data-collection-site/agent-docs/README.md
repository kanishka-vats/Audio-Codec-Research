# Hindi speech collection and annotation site

Collects read speech (and later listening judgements) for a study of whether a neural codec damages the Hindi plain/aspirated contrast.

## Roles
- **Admin** (the researcher): creates keys, monitors sessions, reviews and exports data at `/admin`.
- **Speaker**: opens a key link, gives consent, reads carrier sentences (under 5 minutes).
- **Listener**: opens a key link and picks which of two words they heard.

## Run locally
```
bun install
bun run start                  # real app, needs .env and the Supabase schema
bun run test/dev-server.ts     # in-memory data on http://localhost:3100 (admin / test-password)
bun test
bun run typecheck
```

## Docs
[architecture](architecture.md) · [data model](data-model.md) · [setup](setup.md) · [recording quality](recording-quality.md) · [admin guide](admin-guide.md) · [decisions](decisions.md) · [testing](testing.md) · [changelog](changelog.md)
