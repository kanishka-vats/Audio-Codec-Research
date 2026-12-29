# Setup

1. Install Bun, then `bun install`.
2. Keep `../data/reading_orders.csv` next to the repo folder.
3. Copy `.env.example` to `.env` and fill it in (descriptions in `supabase_omp_prompt.md`, which is local and gitignored).
4. Put the consent form text in `consent_form.md` in the repo root (committed to git). Participants cannot start while it is empty. Supported formatting: headings, lists, paragraphs, `**bold**`. The four checkboxes are added below it by the site.
5. Apply `supabase/migrations/0001_init.sql` (SQL editor or `supabase db push`); see `supabase_omp_prompt.md` to verify.
6. `bun run start`, open `/admin`, then Stimuli > Import.

## Before sharing the site
:warning: **Change `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env`.** The initial values were written into the project brief.

## Vercel (current deployment)
Production: https://hindi-speech-study.vercel.app (project `hindi-speech-study`, Hobby plan, region `dub1` next to the Supabase database).

Pushing to `main` deploys through GitHub Actions (`.github/workflows/deploy.yml`), after typecheck and tests. It needs these repository secrets (Settings > Secrets and variables > Actions):

| Secret | Value |
|---|---|
| `VERCEL_TOKEN` | a token from https://vercel.com/account/tokens |
| `VERCEL_ORG_ID` | `orgId` in `.vercel/project.json` |
| `VERCEL_PROJECT_ID` | `projectId` in `.vercel/project.json` |

The consent text is `consent_form.md` in git: **edit it, commit and push** to change it on the site.

To deploy by hand instead, run from the **repository root** (the project's Root Directory is `data-collection-site`, and the build copies `data/reading_orders.csv`):
```
vercel deploy --prod
```
- A CLI deploy uploads the files on your computer, including uncommitted edits.
- Environment variables are in Vercel's project settings (`vercel env ls`): the same names as `.env`, plus `TRUST_PROXY=1`. `PUBLIC_BASE_URL` is the production URL. `SESSION_SECRET` differs from the local one.
- Stimulus re-import on the site reads the copy taken at the last deployment.

## Deployment notes
- HTTPS is required: browsers give no microphone access over plain HTTP, except on `localhost`. Phones on your network therefore need an HTTPS tunnel or a real deployment.
- Set `PUBLIC_BASE_URL` to the public origin (used in participant links).
- Behind a reverse proxy set `TRUST_PROXY=1`, otherwise rate limits see one address for everyone.
- Run one server process (rate limits are in memory).
- A new machine needs `.env`, which is not in git.
