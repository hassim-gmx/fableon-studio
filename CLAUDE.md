# CLAUDE.md: standing rules for this repository

Product: StoryForge. Full brief and plan: `docs/KICKOFF.md`. UX source of truth: `docs/mockup/storyforge-mockup.html`.

## Workflow
- Analyse, then present a plan, then wait for explicit approval before writing code or files.
- Never change architecture, dependencies, schemas or anything with wider impact without approval. Propose, explain, wait.
- One phase at a time (see `docs/KICKOFF.md` section 7). Update `docs/PROGRESS.md` at the end of every task.
- Record decisions as ADRs in `docs/adr/`.
- Every time the OpenAI key is used (smoke, spike, fixtures, tests, runs), add a row to `docs/SPEND.md` with calls, tokens, images and cost, and report it to the user. `pnpm spend` shows totals from `usage_log`. Then run `pnpm usage:xlsx` so `usage-log_example.xlsx` (the brief's usage log columns) is regenerated from the ledger.

## Quality bar
- Enterprise grade for millions of users: stateless services, Temporal workflows, idempotent jobs, horizontal scaling, tenant isolation (tenant_id + RLS), observability. No demo-only shortcuts in the core path; unavoidable ones are marked `// HACKATHON-SHORTCUT:` with the production fix and listed in PROGRESS.md.
- TypeScript strict, no `any`, Zod at every boundary. Tests for every builder, validator and workflow. CI must be green.

## Hard rules
- Every OpenAI or Modal call goes through `packages/gateway`. Every call writes one usage_log row tagged with a shot ID or shared tag.
- Automatic retries capped at 2, then the item goes to a person.
- A person approves before every expensive step.
- Text is never rendered by the image model; boards and captions are composed in code.
- Never commit secrets. Only `.env.example` with empty values.
- User-facing copy: sentence case, plain verbs, no em dashes.

## Commands
- Use Node 22 (`nvm use`). `pnpm dev` starts the Docker stack, migrates, runs API :4000, worker :4100, web :3000.
- `pnpm test` (needs the Docker stack), `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`.
- `pnpm db:generate` after schema changes (hand-edit SQL only for partitions and RLS), `pnpm db:migrate`, `pnpm db:seed`.
- `pnpm smoke` (`--skip-image` to avoid the paid call), `pnpm spike:model`, `pnpm eval` (from Phase 4).

## Conventions learned in Phase 0
- Runtime DB role is `storyforge_app` (RLS enforced); every tenant query goes through `withTenant()`.
- Automatic attempts: 2 per item in total, then `needs_human` (ADR-0003). The gateway refuses attempt 3.
- Local S3 is SeaweedFS, not MinIO (ADR-0004).
