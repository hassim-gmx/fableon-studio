# StoryForge: Claude Code Kickoff

You are the lead engineer building StoryForge from an empty repository to a production-grade, enterprise-ready product. This file is your brief. Read all of it before writing anything. The working name is **StoryForge** (a final brand name may replace it later; keep the name in one config constant so a rename is a one-line change).

---

## 0. How we work (non-negotiable)

1. **Analyse, then plan, then wait.** For every phase: read the relevant docs and code, write a short analysis, then a concrete plan (files to create or change, schemas, commands, tests, risks). **Stop and wait for my explicit approval before writing code or files.**
2. **No architecture changes without approval.** The decisions in section 4 are locked. If you believe one is wrong, explain why and propose an alternative; do not change it on your own.
3. **One phase at a time.** Finish a phase, run its acceptance checks, show me the result, update `docs/PROGRESS.md`, then plan the next phase.
4. **Enterprise grade, always.** Every solution must be designed for millions of users, massive concurrent traffic and high transaction volume: stateless services, queue or workflow driven work, idempotent operations, horizontal scaling, tenant isolation, observability. No demo-only shortcuts in the core path. If a shortcut is unavoidable for the hackathon deadline, flag it as `// HACKATHON-SHORTCUT:` with the production fix, and list it in `docs/PROGRESS.md`.
5. **Secrets.** Never commit a real key. Only `.env.example` files with empty values are committed. Never print keys in logs or test output.
6. **Every model call goes through the Model Gateway** (section 4.5). Nothing calls OpenAI or Modal directly. Every call writes one usage-log row.
7. **Ask instead of guessing** when a requirement is ambiguous. Keep questions short and batched.
8. **Plain writing.** User-facing copy: sentence case, plain verbs, no em dashes, nothing that reads as AI-generated.

---

## 1. Reference material (read in this order)

| Path | What it is |
| --- | --- |
| `docs/brief/00_Brief_Track-02.pdf` | The hackathon brief (Track 02: Characters, Locations & Shot Images). Hard requirements and judging criteria. |
| `docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf` | The sample input. 3 scenes, 17 shots, 13 dialogue lines, 73 s, 16:9, 24 fps. |
| `docs/brief/sample-storyboard-S03.png`, `docs/brief/sample-keyframe-S03_SH03.png` | Expected output quality and board layout. |
| `docs/01-plan-architecture.md` | Full build plan and architecture (v2 sections supersede v1 where they differ: Temporal replaces BullMQ). |
| `docs/02-production-stack.md` | Tools, libraries, DevOps, hosting plan, cost levers. |
| `docs/03-accounts-env-setup.md` | Every external account and env variable. |
| `docs/mockup/storyforge-mockup.html` | **The UX source of truth.** Open it in a browser and click through every screen. Match its flows, layout, copy and interactions. Its colours are a temporary theme. |
| `docs/setup/StoryForge_Setup_Tracker.xlsx` | Which accounts and env variables are ready. |

If a reference file is missing, tell me before planning.

---

## 2. Product vision (what we are building and why)

### 2.1 The problem
Generating one beautiful image is easy. Generating sixty where the same boy has the same face, hair and clothes in every shot, in the right place, with the right expression, is not. Today creators re-prompt and check every frame by eye, and generating keyframes one by one takes enormous time. **StoryForge removes that time.** It turns an approved Shot Planner into an on-model reference library, one storyboard per scene, and a final keyframe per shot, with AI doing the checking and humans only making decisions.

### 2.2 Who uses it
Studios and creator teams in an organisation: producers, directors, art leads, reviewers, animators. It is multi-user and collaborative from day one. It feeds the next tracks of the pipeline (voice and video).

### 2.3 Core promise
- **On model, every frame.** Same character, same wardrobe, same props, right place, right time of day, right expression.
- **Automated with review loops.** Every generating step reviews its own output against the plan and regenerates what fails (capped), so people only see work that already passed a check.
- **People decide, AI checks.** Humans approve at each gate; nothing expensive runs without approval.
- **Pay only for approved work.** Drafts cheap, finals sharp, single-item fixes, cost visible everywhere.
- **Set it and walk away.** The keyframe run happens in the cloud, can run overnight, and notifies the team.

### 2.4 The end-to-end flow (match the mockup)

1. **Sign in and organisation home.** Sign in with Google, Microsoft, email or SSO. Land on the organisation's projects: grid of projects with stage, progress, team, open comments; tabs for All, Needs my review, Created by me, Finished; a "Waiting on you" list and recent activity. **New project** = name, Shot Planner PDF upload, format, budget cap, team members. A project always starts with uploading a Shot Planner.
2. **Import.** Read the PDF. Show what was found and check it against the planner's own header counts (scenes, shots, dialogue lines, running time). Suggest extras not in the cast table (for example "Villagers"). Optional upload of existing reference images, which are used instead of generating new ones.
3. **Plan and Production Bible.** The planner becomes versioned memory files (the Production Bible, section 2.5) that every later prompt is built from and every review is graded against. The creator reviews and edits characters, locations, shots and story rules, then approves.
4. **Library.** Categorised: **Characters, Expression sheets, Locations, Environments, Props, Style.** Each asset is generated (or taken from upload), reviewed attribute by attribute against its Bible file, auto-regenerated on failure (max 2), then approved by a person. Approve per item or per category.
   - **Expression sheets:** per character, **only the expressions the story needs**, derived from each shot's emotion and dialogue delivery note. Each face lists the shots that use it. Characters without close-ups or emotion needs get no sheet. (Sample: Theo 7, Mara 3, Ben 4.)
   - **Environments:** each location at each time of day the story uses (pasture morning, afternoon, dusk, night; village morning, afternoon, dusk; forest dusk).
   - **Props:** signature props tracked for continuity (crook, lantern, spectacles, hammer).
   - **Style frame:** chosen first; attached to every image call.
5. **Storyboards.** One board per scene, one 16:9 panel per shot, captioned with shot ID, framing, action and dialogue exactly like the sample. Pilot scene first, then the rest using the pilot's approved panels as extra references. Each panel is reviewed and auto-fixed (max 2). The creator approves each board.
6. **Canvas editor (for any panel, keyframe or library image).** Full-screen editor:
   - Drag on the image to **select an area**, then either **Ask AI to change** only that area (masked edit, only that region changes) or **Comment** on that area.
   - **Pin** tool for point comments. Zoom. Show or hide comment areas.
   - Side tabs: **AI review** (checks, score, reviewer note, "Apply suggested fix"), **Comments** (threads numbered to match areas on the image), **Versions** (every version kept, revert free), **Details** (shot spec).
   - Previous and next navigation through the scene without closing.
7. **Comments and collaboration, everywhere it is useful.** Library items, plan shots, board panels, keyframes, the animatic timeline. Threads with replies, @mentions with autocomplete of organisation members, "Request a change" type (shows as Change requested), resolve and reopen. A project-wide comments drawer with filters (Open, Mentions me, Resolved). Mentioned and participating users are notified (in-app bell, email, optional Slack and browser push). Notifications deep-link to the exact comment and area.
8. **Keyframe run (pre-flight).** After all boards are approved, show a summary: scenes, shots, keyframes, characters with shot counts, locations, cost estimate, time estimate, budget after the run. Then a configurable run:
   - **Now** (live, streams results). Review flow: **All scenes in one go**, **Scene by scene** (pause after each storyboard; the team approves that scene's keyframes, then the next scene starts), or **Pilot scene first** (run one scene, pause, then the rest). Optional **preview drafts first** pass. Show each keyframe as it finishes.
   - **Overnight** (OpenAI Batch API, about half price). Start time (now or scheduled), ready-by time, pause the run if more than N keyframes need a person, pre-select for bulk approval above a score (a person still approves), notify when done, after each scene, or only on problems.
   - **Both:** include, exclude and reorder scenes; automatic fixes per keyframe 0 to 2; end frames for moving shots on or off; run budget cap; reviewers to notify.
9. **Run monitor.** Progress per scene and per round (draw, agent review, fix rounds, continuity pass), live counts (ready, passed, need a person, spent), activity feed, cancel. In paused flows, a clear "S01 is ready for review. Approve S01 and continue" gate. The run keeps going with the tab closed.
10. **Review keyframes.** Grouped by storyboard: a tile to open the board, then every keyframe of that scene as a preview grid with score, flags with reasons, comment counts. Approve per scene or all passed. Flagged ones open in the canvas editor with panel comparison, Accept anyway, or redraw with a note.
11. **Animatic.** Video-style player of the keyframes at the planner's shot durations (subtle Ken Burns motion), **subtitles for each scene separately** (dialogue with speaker; sound cue in brackets when there is no dialogue), play and pause, previous and next shot, speed, full screen, a timeline segmented by shot with comment markers, "comment at this moment", play the whole film or one scene, a shots list, and a subtitles tab with one `.srt` per scene.
12. **Export and hand-off.** ZIP in the brief's folder layout plus subtitles, review notes, comments, usage log, cost per shot, and `manifest.json` for the voice and video tracks (section 6.4). Buttons to send to the voice and video tracks (webhook). Cost dashboard: total spend, cost per approved keyframe, first-time approval rate, retries.

### 2.5 Production Bible (project memory)
Small, versioned JSON files per project, stored in Postgres (JSONB) with history:
`film.json`, `style.json`, `characters/<id>.json` (must_have, must_not, signature props, expression map, ref ids, visual_caption), `locations/<id>.json` (landmarks, layout, lighting per time of day), `scenes/<id>.json` (time of day progression, cast, prop and wardrobe state), `shots/<id>.json` (normalised spec, derived expression, camera, keyframe plan), `continuity.json` (cross-scene ledger).
Rules: plan text is the source of truth (the model may add detail, never contradict); after an asset is approved, a vision call captions it back into `visual_caption`; changing a Bible file marks dependent images stale (never silently regenerates); prompts load only the files they need.

### 2.6 Consistency engine
- **References, not adjectives.** Every image call attaches: style frame, every character in the shot (plus the mapped expression face), the location or environment reference, the previous approved panel for continuity, and for keyframes the approved panel as composition source.
- **Deterministic prompt builder** in code from Bible files in a fixed slot order: STYLE, LIGHT, PLACE, CAST, ACTION, FACE, CAMERA, CONTINUITY, NEVER. The LLM only fills the expression line and fix deltas.
- **Text never comes from the image model.** Panels are generated individually; boards, captions, crops and exports are composed in code.
- **16:9:** if the image model has no native 16:9 size, generate the nearest landscape size and centre-crop in code; prompts keep action in the safe area.

### 2.7 AI review (every stage)
Vision review with structured JSON output. Checks: needed and relevant (shows the beat; not a near-duplicate of a neighbour), characters, identity, wardrobe and props, expression, framing and camera, location and time of day, continuity with neighbours and `continuity.json`, technical quality (anatomy, artefacts, sharpness, aspect), story rules (wolf natural, nobody harmed), clean frame (no text). Keyframes also get a numeric identity score from the Modal scorer (OWLv2 crops plus DINOv2 similarity to the reference). **Pass = every hard check passes and composite score ≥ 85; if the vision judge and the numeric score disagree, flag instead of pass.**

### 2.8 Keyframe count rule
One keyframe per shot (required). Shots with camera movement or a clear action change also get an end keyframe (toggle). Sample: 17 shots, 19 keyframes (S01_SH03 push-in, S03_SH05 tracking).

### 2.9 Cost and efficiency (judged)
Draft at low quality; high quality only for locked references and approved keyframes. Overnight lane on the Batch API at half price. Content-addressed cache (same inputs, zero cost). Edit instead of regenerate for fixes. Retry cap of 2. Budget guard (warn at 70%, hard stop at 90%, pre-click estimates on every expensive button). Library and style costs are allocated to shots by appearance. Target on the sample: about $7.30 total, about $0.38 per approved keyframe (rates are config, confirm at kick-off).

---

## 3. Hackathon constraints (from the brief, all mandatory)

- Models: `gpt-6.2-sol` (text and vision) and `gpt-image-2.6-sunburst` (images). OpenAI budget $50. Modal GPU within the $30 free credit.
- Human checkpoints: each library reference approved; each storyboard approved; each final image approved. Expensive steps start only after the previous checkpoint is approved. Rejecting takes one short comment and the item returns with it applied.
- Fix one panel: only that panel is regenerated, never the whole board.
- Final images: shown as soon as each is ready (Live lane does this; the demo uses Live).
- Quality setting: draft or final.
- Cap automatic retries: after two failed attempts, hand the item to a person.
- Log every model call: `time, shot_id, step, model, input_tokens, output_tokens, images, gpu_seconds, cost_usd`. Report cost per shot and per final image including retries.
- Deliverables: `library/characters/<id>.png`, `library/locations/<id>.png`, `storyboards/S0X_storyboard.png`, `keyframes/S0X_SHYY.png`, review notes per panel, usage log CSV with total cost per shot, README (how to run, which models, where keys go), demo video ≤ 3 minutes.
- Bonus: expression sheets, continuity check across scenes. We do both.
- Deadline: **Sunday 29 Nov 2026, 9 PM IST.** See section 7.0 for the critical path.

---

## 4. Architecture (locked)

### 4.1 Monorepo
pnpm workspaces + Turborepo, TypeScript strict everywhere, Node 22 LTS.
```
storyforge/
  apps/
    web/          Next.js (App Router) studio UI
    api/          Fastify HTTP API, SSE, webhooks
    worker/       Temporal workers (activity pools: text, vision, image, compose, notify)
  packages/
    shared/       Zod schemas, types, constants (shared by all apps)
    db/           Drizzle schema, migrations, repositories
    gateway/      Model Gateway (OpenAI sync + Batch, Modal scorer), pricing, usage ledger
    bible/        Production Bible types, writer, validator, prompt builder
    review/       Review schemas, rubric, pass rules
    compose/      sharp + satori: crops, boards, captions, SRT, ZIP, manifest
    workflows/    Temporal workflow definitions (deterministic code only)
    ui/           shared React components (from the mockup)
  modal/scorer/   Python: OWLv2 + DINOv2 identity scorer (web endpoint)
  infra/          docker-compose (local), Terraform (AWS, later)
  docs/           this file, reference docs, PROGRESS.md, ADRs
  scripts/        smoke.ts, seed.ts, eval.ts
```

### 4.2 Stack
Next.js + Tailwind + shadcn/ui + TanStack Query + Zustand · Fastify + Zod · Clerk (organisations = tenants) · Temporal (TypeScript SDK) · Postgres + Drizzle · Redis (cache, pub/sub, rate limits) · Cloudflare R2 via AWS S3 SDK · OpenAI Node SDK · Modal (Python) · sharp, satori, @resvg/resvg-js, archiver · pdfjs-dist · Resend, web-push, Slack webhooks · pino, OpenTelemetry, Sentry, Langfuse · Vitest, Playwright, MSW.
Hosting: hackathon on Vercel (web) + Railway (api, worker) + Neon + Upstash + R2 + Temporal Cloud (or dev server) + Modal. Production on AWS ap-south-1 (ECS Fargate, RDS/Aurora, ElastiCache, Secrets Manager) via Terraform. Same code, config only.

### 4.3 Services
- **web:** UI only. Talks to `api` over REST and SSE. Never calls models.
- **api:** stateless. Auth (Clerk JWT, org = tenant), CRUD, approvals, presigned uploads, starts workflows and sends signals, SSE stream per project (Redis pub/sub fan-out), webhooks out.
- **worker:** Temporal workers by task queue: `text`, `vision`, `image`, `compose`, `notify`. Scales on backlog.
- **Temporal workflows:** `ProjectIntakeWorkflow`, `LibraryWorkflow` (child `AssetWorkflow` per asset), `StoryboardWorkflow` (per scene), `KeyframeRunWorkflow` (config, signals `approveScene`, `cancel`, query `status`; sleeps on Batch), `RegionEditWorkflow`, `ExportWorkflow`. Approvals arrive as signals; workflows wait days at no cost.

### 4.4 Data model (Postgres, every row has `tenant_id`, row-level security on)
`organization, member, project, project_member, plan, bible_file (path, version, json), asset (kind: character|expression_sheet|location|environment|prop|style, status), asset_version (image_key, quality, prompt_hash, review_id), scene, shot (keyframe_plan), panel_version, keyframe_run (config_json, lane, flow, status, cost_estimate, cost_actual), keyframe (run_id, shot_id, slot start|end, attempt, image_key, review_id, status), review (target, version_id, checks_json, scores_json, verdict, fix_delta), batch_job, approval (entity, version_id, decision, comment, actor), comment_thread (target_type, target_id, area_json, kind comment|change, status, assignee), comment (thread_id, author, body, mentions[]), notification (user, event, payload, read_at, channels), usage_log (partitioned by month), job (idempotency_key, status, attempt, error), export.`

### 4.5 Model Gateway (single entry point for all model and GPU calls)
```
gateway.text({ tenantId, projectId, shotId, step, messages, schema, lane })     -> { json, usage }
gateway.vision({ tenantId, projectId, shotId, step, images, messages, schema, lane }) -> { json, usage }
gateway.image({ tenantId, projectId, shotId, step, promptSpec, refs, quality, size, mask?, lane }) -> { imageKey, usage }
gateway.score({ tenantId, projectId, shotId, image, refs }) -> { identity, quality, gpuSeconds }
Live lane:      budget check -> cache lookup (content hash) -> rate limit (token bucket per model/key) -> call -> usage_log row -> return
Overnight lane: budget check -> cache lookup -> append JSONL (custom_id = entity id) -> submit Batch -> workflow sleeps -> split results by custom_id -> usage_log per row
```
Prices live in config. 429 backoff does not count as an attempt; a bad output does. Hard cap of 2 automatic attempts, then `needs_human`.

### 4.6 Realtime and notifications
Every state change publishes a typed event (`asset.updated`, `panel.reviewed`, `run.progress`, `run.paused`, `comment.created`, `notification.created`, ...) to Redis; the API streams per-project events over SSE. Notifications are created by the `notify` queue and delivered in-app, email (Resend), Slack, web push, with per-user preferences.

### 4.7 Security
Clerk auth on every route; tenant scoping in every query plus Postgres RLS; presigned URLs that expire in minutes; upload validation (type, size, single readable image or PDF); planner text treated as data, never instructions; secrets only in env or Secrets Manager; Cloudflare WAF and rate limits in front; audit log of approvals.

---

## 5. Engineering standards
- TypeScript strict, no `any`. Zod validation at every boundary (HTTP, env, model outputs, Bible files).
- Idempotency keys on every job and mutation; content-addressed object keys (`sha256` of inputs).
- Structured logs with trace IDs; no secrets in logs.
- Tests: unit (Vitest) for builders, validators, pricing, SRT, composer; integration with mocked OpenAI (MSW) and a test Postgres; Playwright e2e for the golden path; **eval gate** that runs the sample planner through library, S01 board and 3 keyframes at low quality and fails if pass rate or identity drops, or cost per keyframe rises > 15%.
- Accessibility: keyboard reachable, visible focus, reduced motion respected, colour contrast AA, light and dark themes.
- Responsive down to 390 px wide (match the mockup's mobile behaviour).
- Performance: API p95 < 300 ms for reads; UI interactions < 100 ms; images via CDN with sizes.
- Conventional commits, small PRs per task, CI green before merge.

---

## 6. Key specs

### 6.1 Prompt builder template
```
[STYLE] Warm hand-painted 2D animated film still, soft painterly texture, cinematic 16:9. Match the attached style frame.
[LIGHT] {scene time of day lighting from bible}
[PLACE] {location}, same layout as the attached reference: {landmarks}
[CAST] Exactly these characters, matching their attached references exactly: {name, canonical look, signature prop}
[ACTION] {shot action}
[FACE] {expression from emotion + delivery note, matched to the expression sheet face}
[CAMERA] {framing}, {camera}, {angle}; keep the main action inside the centre 16:9 safe area
[CONTINUITY] {from previous approved panel and continuity.json}
[NEVER] No text, letters, captions or watermarks. No extra named characters. Do not change faces, hair or clothing from the references.
```

### 6.2 Review output schema
```
{ target, version_id, verdict: "pass"|"warn"|"fail", score: 0-100,
  checks: { needed, characters, identity, wardrobe_props, expression, framing, location_time, continuity, technical, story_rules, clean_frame }: "pass"|"warn"|"fail",
  identity_score?: number, note: string (1-2 lines), fix_delta: string|null }
```

### 6.3 Board layout (code-composed)
Title bar: film title, scene number, scene name. Grid by panel count: 4 = 2x2, 6 = 3x2, 7 to 9 = 3x3, 10 = 4x3. Caption: **shot ID**, framing, short action; second line italic `SPEAKER: "dialogue"` or `(No dialogue. {sound}.)`. Exported PNG has no status chips.

### 6.4 manifest.json (hand-off to voice and video)
```
{ project, film: { title, aspect: "16:9", fps: 24, runtime_s },
  scenes: [ { id, name, time_of_day, subtitles: "subtitles/S01.srt",
    shots: [ { id, start_s, seconds, framing, camera, characters, location, action, emotion, sound,
      dialogue: { speaker, line, delivery } | null,
      keyframes: [ { slot: "start"|"end", file: "keyframes/S01_SH01.png", url, sha256, review_score } ] } ] } ],
  library: { characters: [...], expressions: [...], locations: [...], environments: [...], props: [...] },
  cost_usd_total, generated_at }
```

### 6.5 Usage log
Exactly the brief's columns for export; internally also `tenant_id, project_id, job_id, attempt, lane, quality`. Shared calls tagged `PLAN`, `STYLE`, `LIBRARY:<id>`, `BOARD:<scene>` and allocated to shots by appearance in `cost-per-shot.csv`.

---

## 7. Implementation plan

Each phase ends with: acceptance checks passing, a short demo to me, `docs/PROGRESS.md` updated, and my approval before the next phase. Tasks tagged **[H]** are on the hackathon critical path; **[V1]** can follow after submission but must be designed for now (schemas and interfaces exist from Phase 0).

### 7.0 Critical path to Sunday 9 PM
Phase 0 → 2 → 3 (characters, locations, style, review loop) → 4 (boards, review, one-panel fix) → 6 (Live lane, scene by scene) → 7 (keyframe review, simple animatic) → 8 (exports, CSVs, README) → demo. Comments, Overnight lane polish, full canvas editor and org home get a minimal version first, then complete in V1. **If S01 is not on model by Saturday 8 PM, stop adding features and fix consistency.**

### Phase 0: Foundations **[H]**
- Monorepo, tooling (ESLint, Prettier, tsconfig strict, Turborepo), Docker Compose (Postgres, Redis, Temporal dev server, MinIO), `.env.example` files, Zod env validation that refuses to boot on missing vars.
- Drizzle schema for **all** tables in 4.4 with migrations and RLS policies; seed script.
- Model Gateway with pricing config, usage ledger, cache, budget guard, rate limiter, retry policy; unit tests.
- Temporal worker scaffold with task queues; one hello workflow.
- SSE endpoint with Redis pub/sub.
- CI (GitHub Actions): lint, typecheck, test, build.
- `scripts/smoke.ts`: every external service reachable (docs/03 section 8).
- **Model spike:** reference-image limit, supported sizes, mask edit support, input fidelity, real prices, Batch support for `gpt-image-2.6-sunburst`. Write results to `docs/adr/0001-model-capabilities.md`.
- Acceptance: `pnpm dev` runs everything locally; smoke passes; one logged image call with shot ID `SMOKE` appears in `usage_log`.

### Phase 1: Organisation, projects, shell **[H minimal, V1 full]**
- Clerk sign-in (Google, Microsoft, email, SSO later), organisations as tenants, members and roles.
- Org home: project grid, tabs, waiting on you, activity; New project modal with planner upload to R2 (presigned).
- Project shell: rail with 9 steps and live step status, top bar (presence, comments count, notifications, theme), light and dark theme tokens from the mockup.
- Acceptance: create a project with the sample PDF; it appears for another org member; tenant isolation test passes.

### Phase 2: Intake and Production Bible **[H]**
- pdfjs extraction; `gpt-6.2-sol` structured output to the plan schema; validator against header counts and references; suggested extras.
- Bible writer producing all files in 2.5; versioning and staleness tracking.
- Import and Plan screens; approve gate as a workflow signal.
- Acceptance: sample planner parses to 3 scenes, 17 shots, 13 dialogue lines, 73 s, 4 characters + villagers suggested, 3 locations, 14 expressions derived; golden-file test.

### Phase 3: Library **[H core, V1 props/environments polish]**
- Style frame candidates and lock. Characters, extras, locations: 2 low candidates, attribute review against Bible, auto-regenerate (max 2), creator approval, lock at high quality, caption write-back.
- Expression sheets from shot emotions; environments per location and time of day; props.
- Library screen with category tabs, per-category approval, comment badges.
- Acceptance: all sample assets generated and approved; review results stored; costs logged per asset.

### Phase 4: Storyboards **[H]**
- Prompt builder (6.1) with reference attachment rules; parallel panel generation at low quality; per-board review (6.2); auto-fix with retry cap; pilot scene first.
- Composer: board PNG matching 6.3 and the sample; captions via satori.
- One-panel fix by one-line comment (edit of the current version); versions and revert.
- Canvas editor v1 **[H]**: open panel, AI review tab, versions, details, prev/next. Area select + masked "Ask AI to change" **[H if the spike confirms mask edits, else V1]**.
- Acceptance: three boards approved; fixing one panel regenerates only that panel; board recomposes at zero model cost.

### Phase 5: Collaboration **[H minimal: comments + mentions in editor and drawer; V1 full]**
- Threads on every target type, area and pin anchors, change requests, resolve and reopen, mention autocomplete of org members, comments drawer with filters.
- Notifications: in-app bell with deep links, email (Resend), Slack, web push; per-user preferences.
- Acceptance: user A mentions user B on an area of S03_SH02; B gets bell + email; the link opens the editor on that area.

### Phase 6: Keyframe run engine **[H Live lane + scene by scene; V1 Overnight full]**
- Pre-flight summary and all options in 2.4 step 8, cost and time estimates, budget after run.
- `KeyframeRunWorkflow`: frozen inputs snapshot, scene order and scope, flows (all, scene by scene, pilot), draft preview pass, retries 0 to 2, budget cap, pause threshold, schedule start, Batch lane with custom_id matching and partial resubmit, agent review + Modal identity score, continuity pass, notifications.
- Run monitor screen with per-scene progress, gate card, activity feed, cancel.
- Acceptance: scene-by-scene run on the sample pauses after S01, resumes on approval, finishes 19 keyframes; an Overnight run submits a Batch and resumes the workflow on completion.

### Phase 7: Review keyframes and animatic **[H review + basic player; V1 full player]**
- Keyframe review grouped by storyboard; approve per scene or all passed; flagged items in the editor with panel comparison.
- Animatic player per 2.4 step 11; per-scene SRT generation; timeline comments.
- Acceptance: play S03 with correct durations and subtitles; download S03.srt; comment at 00:50 shows on the timeline for other users.

### Phase 8: Export, hand-off, reporting **[H]**
- `ExportWorkflow`: ZIP in the brief's layout plus subtitles, review notes, comments.json, `usage-log.csv`, `cost-per-shot.csv`, `manifest.json` (6.4); webhooks to voice and video tracks; cost dashboard.
- README: how to run, models called, where keys go.
- Acceptance: export from the sample run matches the brief's folder names exactly; CSV totals equal the ledger.

### Phase 9: Hardening and launch readiness **[V1, start in parallel where cheap]**
- OpenTelemetry traces end to end, Sentry, Langfuse, dashboards and alerts.
- Eval gate in CI; Playwright golden path; k6 load test of API and SSE (target: 10k concurrent SSE connections per region, API p95 < 300 ms); chaos test of worker restarts during a run.
- Security review (RLS tests, authz on every route, dependency and container scans), backups and restore drill, Terraform for AWS staging and production, blue/green deploys, Temporal worker versioning.
- Demo video script (≤ 3 minutes) and submission package.

---

## 8. Your first task
1. Read every file listed in section 1 and click through the mockup.
2. Reply with: (a) your understanding of the product in 10 lines, (b) gaps or contradictions you found across the docs, (c) questions for me, (d) the detailed plan for **Phase 0** (exact files, schemas, commands, tests, acceptance checks, estimated time).
3. Then stop and wait for my approval.
