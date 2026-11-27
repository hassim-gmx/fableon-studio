# StoryForge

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

- `gpt-6.2-sol`: plan parsing, prompts, vision review (structured JSON output).
- `gpt-image-2.6-sunburst`: references, storyboard panels, keyframes.
- Modal identity scorer (`modal/scorer`): OWLv2 + DINOv2 similarity for keyframes.

## Where keys go

Never commit keys. Only `.env.example` files with empty values are in the repo.

| File or place                             | Holds                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `.env` (repo root)                        | Server values for API and worker: OpenAI, database, Redis, R2, Temporal, Modal, email, Slack, Sentry |
| `apps/web/.env.local`                     | Browser-safe values only (`NEXT_PUBLIC_*`) and the Clerk secret for the web server                   |
| Railway / Vercel / Modal / GitHub Actions | The same names, deployed values                                                                      |

The OpenAI key is read only by the worker. Full account setup: [docs/03-accounts-env-setup.md](docs/03-accounts-env-setup.md).

Hosted Postgres is Railway (ADR-0005). After the first migration on a hosted database, give the
runtime role a login (ADR-0002): `STORYFORGE_APP_DB_PASSWORD=<from vault> pnpm db:app-role`.

## Layout

```
apps/api        Fastify API: auth, tenancy, idempotent mutations, SSE
apps/worker     Temporal workers per task queue (workflows, text, vision, image, compose, notify)
apps/web        Next.js studio UI
packages/shared Zod schemas, env validation, event types, brand name
packages/db     Drizzle schema, migrations, row-level security, repositories
packages/gateway Model Gateway: pricing, budget guard, cache, rate limits, retries, usage ledger
packages/server-kit Logger, Redis, object storage, hashing, realtime events
packages/workflows Temporal workflow definitions
modal/scorer    GPU identity scorer
infra/          Local Docker stack
```
