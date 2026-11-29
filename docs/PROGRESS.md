# Progress log

| Date | Phase / task | Status | Notes |
| --- | --- | --- | --- |
| 2026-11-27 | Phase 0 planning | Done | Plan approved; retries = 2 attempts total; Modal fallback = vision-only with badge (ADR-0003) |
| 2026-11-27 | Phase 0 foundations | Done, 1 fix waiting on you | Monorepo, env validation, schema for all tables + RLS, gateway, Temporal, SSE, CI, smoke. 113 tests pass. SMOKE row logged on Neon ($0.0265). Spike done (ADR-0001). Hosted DATABASE_URL still uses the owner role. |
| 2026-11-27 | Phase 1 organisation, projects, shell | Built, waiting on keys to try in the browser and deploy | Clerk sign-in, just-in-time org/member provisioning + webhooks, project create with presigned PDF upload, home (tabs, search, waiting on you, activity), project shell (9-step rail, presence, theme). 130 tests pass. On feature/phase-1-shell. |
| 2026-11-27 | Phase 2 intake and Production Bible | Done | PDF text, model extraction, header check, extras, Bible (31 files, versioned), intake workflow with approve signal, Import and Plan screens. Sample: 3/17/13/73 s, villagers, 14 expressions, 19 keyframes. Intake cost $0.08. On feature/phase-2-intake. |
| 2026-11-28 | Phase 3 library | Done | Library and per-asset workflows (style first, then characters, extras, locations, props; faces after their character, environments after their location), AI review per attribute, auto-fix (2 attempts), approve / request a change / use my own image, lock at final quality, caption write-back to the Bible. Sample: 34 references, estimate $3.39. On feature/phase-3-library. |
| 2026-11-28 | Phase 4 storyboards | Built, ready to try | Pilot scene first, then the rest in parallel (ADR-0006). Slot prompts with library refs, one AI review call per board, auto-fix capped at 2, change a whole panel or one dragged area, free revert, boards and captions composed in code (`@storyforge/compose`). Full-screen viewer for panels and library images. Image estimates updated from the ledger (low $0.045). Sample: 17 panels, about $0.85. 178 tests pass. Migration 0003 applied on Railway. On feature/phase-4-storyboards. |
| 2026-11-28 | Phase 5 collaboration (hackathon minimum) | Built, ready to try | Threads on panels and library assets (area, pin or whole image; comment or change request), replies, resolve and reopen, @mention autocomplete of org members, comments drawer (open, mentions me, started by me, resolved), comment badges on panels. Notifications written with the comment (outbox), shown in the bell with deep links that open the editor on the exact thread and area, emailed through Resend by `notifyWorkflow` (idempotent per notification, retried). On feature/phase-5-collaboration. |
| 2026-11-28 | Phase 6 keyframe run (live lane) | Built, ready to try | Pre-flight (scenes, shots, keyframes, characters, cost and time, budget after the run; flow scene by scene, pilot first or all; quality; 0 or 1 automatic fix; end frames; run budget cap; pause threshold; scene include and order). `keyframeRunWorkflow` freezes inputs, draws per scene, reviews with continuity, fixes once, pauses at gates, cancels, notifies (ADR-0007). Run monitor with live counts, per-scene progress and thumbnails, gate card, activity feed. Overnight lane shown, refused until V1. Migration 0004 applied on Railway. On feature/phase-6-keyframe-run. |
| 2026-11-28 | Phase 7 review keyframes and animatic | Built, ready to try | Review keyframes grouped by storyboard: approve one, a scene or all passed; accept a failed one only after confirming (recorded as accepted_anyway); redraw with a note, a suggested fix or a dragged area as the next version through `keyframeRedrawWorkflow` (patch edit, locate, memory of earlier changes, review with the scene); compare with the panel; comments and versions. Animatic: planner timing, Ken Burns motion, per-scene subtitles, play and pause, previous and next, speed, full screen, timeline with comment markers, comment at this moment, shots list, one .srt per scene (`S03.srt`). On feature/phase-7-review-animatic. |
| 2026-11-28 | Phase 8 export, hand-off, reporting | Done | `exportWorkflow` builds the ZIP in the brief's layout (library, storyboards with review-note PDFs, keyframes, subtitles, manifest.json, usage-log.csv, cost-per-shot.csv, review-notes.json, comments.json), streamed to storage in parts with no new dependencies (ADR-0008). Signed, retried, recorded webhooks to the voice and video tracks. Cost dashboard on the Export step. README updated. Acceptance on the sample: folder names exact; both CSVs total the ledger exactly ($8.499484, 238 calls); 70 files, 135 MB, 17 s. Migration 0005 applied on Railway. On feature/phase-8-export. |
| 2026-11-28 | Phase 9 hardening (no new dependencies) | Done, items waiting on approval | Security sweep over every route (401 without credentials, 404 across tenants); chaos test (every worker replaced mid-run, nothing drawn twice); eval gate in CI (14 offline checks) plus measured mode against `eval/baseline.json`; backup and restore drill (`pnpm db:restore-drill`: 44 tables, 1,039 rows match); SSE scale fixes (pipelined presence, stream cap per instance); k6 scripts and an on-demand load workflow; worker identity carries the build; security review, runbooks, demo script, submission guide. Waiting on approval: sharp and satori upgrades, OpenTelemetry and Langfuse, Playwright; waiting on accounts: Terraform for AWS. On feature/phase-9-hardening. |
| 2026-11-28 | Live deploy (free tiers) | Live | Web on Vercel (https://storyforge-studio-lemon.vercel.app); API and worker in one container, Temporal, and image storage on Railway (project feisty-grace, free plan); Postgres on Railway; Redis on Upstash; Clerk development keys. 81 objects the product uses copied from local storage (190 MB); older versions and exports not copied. Base images patched (Node 22.23.5); API image scans clean; worker finding accepted until 31 Dec (owner approved). On feature/deploy. |
| 2026-11-29 | Redraw quality: fix everything in one redraw, memory of corrections, emotion strength (ADR-0009) | Live | `planFix` turns the picked checks into one redraw (whole-picture problems drawn again with every fix numbered, local ones patched in one area); each draw says why the last version failed; previous shot's panel as a continuity reference; medium quality after two failures in a row; a new cache key per version, so asking again never returns the same image. Emotion strength 1 to 5 from the planner's words (capped at 4; pretending drawn as a theatrical 3), stated in prompts and reviews and shown in Details. Concrete framing rules. New `lesson` table (migration 0006 with RLS, applied on Railway): reviews and people's changes become lessons used in later prompts and reviews; "What the AI has learned" on Storyboards and Review keyframes (remove or add rules). Fixed: the database pool had no error handler, so a connection dropped by Railway's proxy crashed the process. Measured on 5 real failed panels (same versions the old redraw had fixed): pass after one redraw 2/5 to 3/5, repeated problems 5 to 1, new problems introduced 2 to 1; small sample, the run stopped on local connection drops. 273 tests, 18 eval checks. On main (3ab5189), CI green, deployed to Railway and Vercel. |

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

## Phase 1 acceptance

| Check | Result |
| --- | --- |
| Create a project with the sample PDF | Pass in API tests (sample planner uploaded to object storage, plan v1 recorded) |
| Appears for another org member | Pass in API tests (Meera sees Kavin's project, read-only) |
| Tenant isolation at the API | Pass: another org gets 404 on every project route |
| Golden path in the browser | Waiting on NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY; Playwright e2e moved to Phase 9 |

## Hackathon shortcuts to fix later
- `AUTH_MODE=dev` lets the local API trust `x-dev-*` headers. Env validation refuses it outside development and test. Fix: none needed in production; remove once Clerk is set up everywhere.
- Keyframes may pass on the vision review alone when the Modal scorer is not configured (ADR-0003). Production fix: require the identity score.
- Langfuse and OpenTelemetry tracing are not wired yet (trace IDs and Sentry are). Fix: Phase 9.
- Overnight lane for single gateway calls is refused until Phase 6; batch file building and result splitting are done and tested.
- One board review call covers every panel in a scene. Fine up to about 12 panels. Production fix: split larger scenes into overlapping review windows.
- Notification outbox: rows are written with the comment, but if the notify workflow cannot be started (Temporal down) they wait unsent. Production fix: a scheduled sweeper workflow that delivers rows with `sent_at` null older than a minute.
- Slack posts to one workspace webhook (`SLACK_WEBHOOK_URL`), off by default per person. Production fix: per-member Slack via a Slack app and user mapping. Web push and the preferences screen follow in V1 (tables exist).
- Overnight (Batch) lane for keyframe runs is refused by the API. Production fix: Batch submit with custom_id per keyframe, workflow sleeps until the batch completes, partial resubmit (gateway batch building is done and tested).
- Tracing: OpenTelemetry and Langfuse not wired (needs new dependencies and a Langfuse account). Sentry and request IDs are.
- Playwright golden path not written (needs Playwright and a Clerk test user).
- Terraform for AWS staging and production, and blue/green on AWS: not written (no AWS account). Railway and Vercel deploy steps are in docs/runbooks/deploy.md.
- k6 load tests written, not yet run against a staging environment (no staging yet).
- Lesson hits can count twice if a review activity is retried (they only rank lessons). Production fix: key each hit by review ID.
- The panel Details tab works the emotion strength out from the shot row, so a strength set by hand in the Bible shows only in prompts and reviews. Production fix: read it from the Bible file.
- Hosting on free tiers for the hackathon: the API and worker share one Railway container (`infra/railway/backend`), Temporal is a single self-hosted server with SQLite on a volume (`infra/railway/temporal`), and image storage is SeaweedFS on a 500 MB volume (`infra/railway/storage`). Production fix: separate API and worker services, Temporal Cloud, Cloudflare R2, a Clerk production instance on our own domain. Railway's free plan pauses services when its monthly credit runs out.
