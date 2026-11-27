# Progress log

| Date | Phase / task | Status | Notes |
| --- | --- | --- | --- |
| 2026-11-27 | Phase 0 planning | Done | Plan approved; retries = 2 attempts total; Modal fallback = vision-only with badge (ADR-0003) |
| 2026-11-27 | Phase 0 foundations | Done, 1 fix waiting on you | Monorepo, env validation, schema for all tables + RLS, gateway, Temporal, SSE, CI, smoke. 113 tests pass. SMOKE row logged on Neon ($0.0265). Spike done (ADR-0001). Hosted DATABASE_URL still uses the owner role. |

## Phase 0 acceptance

| Check | Result |
| --- | --- |
| `pnpm dev` runs everything locally | Pass: API, worker (6 queues) and web up; `/readyz` all green |
| `pnpm smoke` passes | Pass for every configured service (5 pass, 8 skipped for missing keys, 0 fail) |
| One logged image call with shot ID `SMOKE` in `usage_log` | Pass: 1 image, 26 in / 824 out tokens, $0.0265 (placeholder rates) |
| Model spike written to ADR-0001 | Pass: native 16:9, 7 refs, masked edit, Batch for both models; no input_fidelity. About $0.20 at placeholder rates |
| Hosted tenant isolation | Open: moving from Neon to Railway Postgres (ADR-0005); connect as `storyforge_app` (ADR-0002) |
| CI green | Workflow written; first run needs the GitHub remote |

## Open items
- Model prices in `packages/gateway/config/models.json` are placeholders; costs use real token counts but unconfirmed per-token rates.

## Hackathon shortcuts to fix later
- `AUTH_MODE=dev` lets the local API trust `x-dev-*` headers. Env validation refuses it outside development and test. Fix: none needed in production; remove once Clerk is set up everywhere.
- Keyframes may pass on the vision review alone when the Modal scorer is not configured (ADR-0003). Production fix: require the identity score.
- Langfuse and OpenTelemetry tracing are not wired yet (trace IDs and Sentry are). Fix: Phase 9.
- Overnight lane for single gateway calls is refused until Phase 6; batch file building and result splitting are done and tested.
