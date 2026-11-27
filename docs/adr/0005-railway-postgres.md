# ADR-0005: Railway Postgres replaces Neon for the hackathon deploy

- Status: accepted (user decision, 2026-11-27)
- Date: 2026-11-27

## Context
Neon's free tier suspends idle compute; connections from the team's network timed out several
times on 27 Nov (cold starts, and the project was in us-east-2). The API and worker already deploy
on Railway.

## Decision
Use a Railway Postgres service in the same Railway project as the API and worker.
- Deployed services reach it over Railway's private network (`postgres.railway.internal`).
- Local tools use its public proxy URL (`DATABASE_PUBLIC_URL`).
- Owner connection (`DATABASE_URL_UNPOOLED`) runs migrations; the runtime role `storyforge_app`
  (`DATABASE_URL`) serves traffic, exactly as ADR-0002 describes. `pnpm db:app-role` gives it a login.
- Production stays on AWS RDS in ap-south-1 (docs/02). Only env values change.

## Consequences
- No code change; Postgres access is plain `pg` over a connection string.
- Railway Postgres has no built-in pooler. Each process keeps a pool of 10; add PgBouncer on
  Railway before running more than a handful of replicas.
- The Neon project can be deleted once the data there (spike and smoke rows) is no longer needed.
