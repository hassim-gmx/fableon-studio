# FABLEON

Turns an approved Shot Planner into an on-model reference library, one storyboard per scene and a
final keyframe per shot, with AI review at every step and a person approving every expensive one.

Brief and plan: [docs/KICKOFF.md](docs/KICKOFF.md). Decisions: [docs/adr/](docs/adr/). Progress:
[docs/PROGRESS.md](docs/PROGRESS.md).

## Run it locally

Requirements: Node 22 (`nvm use`), pnpm 9, Docker.

```sh
pnpm install
cp .env.example .env              # then fill in values (see "Where keys go")
cp apps/web/.env.example apps/web/.env.local
pnpm dev                          # Docker stack, migrations, API :4000, worker :4100, web :3000
pnpm db:seed                      # demo organisation, 5 members, the sample project
pnpm smoke                        # checks every service; one tiny image call tagged SMOKE
```

The local stack (`infra/docker-compose.yml`) runs Postgres 16, Redis 7, the Temporal dev server
(UI at http://localhost:8233) and SeaweedFS as S3-compatible storage. For the local stack, set:

```
DATABASE_URL=postgresql://storyforge_app:storyforge_app_dev@localhost:5432/storyforge
DATABASE_URL_UNPOOLED=postgresql://postgres:postgres@localhost:5432/storyforge
REDIS_URL=redis://localhost:6379
R2_ACCESS_KEY_ID=storyforge
R2_SECRET_ACCESS_KEY=storyforge-dev-secret
R2_ENDPOINT=http://localhost:9000
AUTH_MODE=dev                     # local only: trusts x-dev-tenant-id / x-dev-user-id headers
```

## Commands

| Command                                              | What it does                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev`                                           | Starts the Docker stack, applies migrations, runs API, worker and web |
| `pnpm test`                                          | Unit and integration tests (needs the Docker stack)                   |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` | Static checks, as CI runs them                                        |
| `pnpm build`                                         | Builds API and worker bundles, the workflow bundle and the web app    |
| `pnpm db:migrate` / `pnpm db:seed`                   | Migrations (owner role) and demo data (runtime role)                  |
| `pnpm smoke`                                         | Every external service reachable; `--skip-image` skips the paid call  |
| `pnpm spike:model`                                   | Model capability spike (about $0.15, capped at $0.50)                 |
| `pnpm eval`                                          | Quality gate; available from Phase 4                                  |

## Models it calls

All model and GPU calls go through `packages/gateway`, which checks the budget, uses the cache,
rate-limits, retries transient errors and writes one `usage_log` row per call.

| Model                    | Used for                                                                                      | Steps in the usage log                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `gpt-6.2-sol`            | Reading the planner, writing the Bible, every AI review, finding the area a change belongs to | `plan parse`, `bible write`, `library review`, `storyboard review`, `keyframe review`, `panel locate`, `keyframe locate`, `library caption`                  |
| `gpt-image-2.6-sunburst` | Library references, storyboard panels, keyframes, and their fixes (edits and area patches)    | `library draft`, `library fix`, `library lock`, `storyboard panel`, `panel fix`, `panel patch`, `keyframe`, `keyframe end`, `keyframe fix`, `keyframe patch` |
| Modal identity scorer    | OWLv2 + DINOv2 identity score for keyframes. Not configured in the hackathon build (ADR-0003) | none yet                                                                                                                                                     |

Boards, captions, masks, crops, subtitles, review-note PDFs and the export ZIP are made in code:
they never call a model and cost nothing.

## Where keys go

Never commit keys. Only `.env.example` files with empty values are in the repo.

| File or place                             | Holds                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `.env` (repo root)                        | Server values for API and worker: OpenAI, database, Redis, R2, Temporal, Modal, email (Resend), Slack, Sentry, `TRACK_WEBHOOK_SECRET` |
| `apps/web/.env.local`                     | Browser-safe values only (`NEXT_PUBLIC_*`) and the Clerk secret for the web server                                                    |
| Railway / Vercel / Modal / GitHub Actions | The same names, deployed values                                                                                                       |

The OpenAI key is read only by the worker. Full account setup: [docs/03-accounts-env-setup.md](docs/03-accounts-env-setup.md).

Hosted Postgres is Railway (ADR-0005). After the first migration on a hosted database, give the
runtime role a login (ADR-0002): `STORYFORGE_APP_DB_PASSWORD=<from vault> pnpm db:app-role`.

## Live deploy

| Part            | Where                                                         | Image                               |
| --------------- | ------------------------------------------------------------- | ----------------------------------- |
| Web             | Vercel, https://storyforge-studio-lemon.vercel.app            | Vercel builds `apps/web`            |
| API and worker  | Railway (one container on the free plan)                      | `infra/railway/backend/Dockerfile`  |
| Temporal        | Railway, private network only                                 | `infra/railway/temporal/Dockerfile` |
| Image storage   | Cloudflare R2 (bucket `fableon-images`, CORS for the web app) | `pnpm storage:check` verifies it    |
| Postgres, Redis | Railway, Upstash                                              | managed                             |

Deploy: `railway up --service api` from the repo root (API and worker),
`railway up infra/railway/<name> --path-as-root --service <name>` for Temporal and storage, and
`vercel deploy --prod` from the repo root for the web app. Production uses the separate
`apps/api` and `apps/worker` images, Temporal Cloud and Cloudflare R2 (see docs/runbooks/deploy.md).

## Export and hand-off

The Export step builds one ZIP (streamed to object storage in parts) in the brief's layout:

```
library/characters/theo.png        one reference per character (plus extras)
library/locations/hillside-pasture.png
library/expressions/ environments/ props/ style/   the bonus references
storyboards/S03_storyboard.png     one board per scene
storyboards/S03_storyboard_review.pdf   its AI review notes, as in the sample
keyframes/S03_SH03.png             one 16:9 keyframe per shot (approved only)
keyframes/S03_SH05_end.png         end frames for moving shots
subtitles/S03.srt                  one subtitle file per scene
manifest.json                      for the voice and video tracks (KICKOFF 6.4)
usage-log.csv                      the brief's columns, one row per model call
cost-per-shot.csv                  shared calls split across the shots they serve
review-notes.json, comments.json, README.txt (lists anything left out)
```

Both CSVs total exactly the project's ledger in `usage_log`.

**Webhooks to the voice and video tracks.** An organisation admin sets each track's https address
on the Export step. Each delivery is a `POST` with JSON
`{ event: "storyforge.export.ready", track, export: { id, sha256, size_bytes, zip_url, expires_in_s }, manifest }`,
where `zip_url` and each keyframe `url` in the manifest work for 15 minutes. Verify the
`StoryForge-Signature: t=<unix>,v1=<hex>` header as HMAC-SHA256 of `<t>.<raw body>` with
`TRACK_WEBHOOK_SECRET`. Deliveries are retried for about 15 minutes; a 4xx answer (other than 408
or 429) is not retried. Every attempt is recorded in `webhook_delivery`.

## Layout

```
apps/api        Fastify API: auth, tenancy, idempotent mutations, SSE
apps/worker     Temporal workers per task queue (workflows, text, vision, image, compose, notify)
apps/web        Next.js studio UI
packages/shared Zod schemas, env validation, event types, brand name
packages/db     Drizzle schema, migrations, row-level security, repositories
packages/gateway Model Gateway: pricing, budget guard, cache, rate limits, retries, usage ledger
packages/server-kit Logger, Redis, object storage (with multipart upload), hashing, realtime events
packages/bible   Plan schema, Production Bible, prompt builders, run plan and estimates
packages/review  Review schemas and pass rules
packages/compose Boards, masks, patches, subtitles, review-note PDFs, ZIP writer, cost reports
packages/workflows Temporal workflow definitions
modal/scorer    GPU identity scorer
infra/          Local Docker stack
```
