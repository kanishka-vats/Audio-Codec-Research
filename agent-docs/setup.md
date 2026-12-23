# Setup

1. Install Bun, then `bun install`.
2. Keep `../data/reading_orders.csv` next to the repo folder.
3. Copy `.env.example` to `.env` and fill it in (descriptions in `supabase_omp_prompt.md`, which is local and gitignored).
4. Put the consent form text in `consent_form.md` in the repo root (gitignored). Participants cannot start while it is empty. Supported formatting: headings, lists, paragraphs, `**bold**`. The four checkboxes are added below it by the site.
5. Apply `supabase/migrations/0001_init.sql` (SQL editor or `supabase db push`); see `supabase_omp_prompt.md` to verify.
6. `bun run start`, open `/admin`, then Stimuli > Import.

## Before sharing the site
:warning: **Change `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env`.** The initial values were written into the project brief.

## Deployment notes
- HTTPS is required: browsers give no microphone access over plain HTTP, except on `localhost`. Phones on your network therefore need an HTTPS tunnel or a real deployment.
- Set `PUBLIC_BASE_URL` to the public origin (used in participant links).
- Behind a reverse proxy set `TRUST_PROXY=1`, otherwise rate limits see one address for everyone.
- Run one server process (rate limits are in memory).
- A new machine needs `.env`, `consent_form.md` and the data folder; none are in git.
