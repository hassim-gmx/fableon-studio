# FABLEON

**From Vision to Every Frame.**

**Live app: https://storyforge-studio-lemon.vercel.app**

FABLEON turns an approved Shot Planner (a PDF listing every scene, shot, character, line and
emotion) into an on-model reference library, one storyboard per scene and a final keyframe per
shot. AI reviews every image; a person approves every step that costs money.

## User manual: from sign-in to export

You need a Shot Planner PDF. To try it, use the sample:
[Shot-Planner_The-Boy-Who-Cried-Wolf.pdf](docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf).

The left side of every project lists nine steps. Each step opens when the one before it is
approved, and anything that costs money shows its price on the button first.

### 1. Sign in

1. Open the [live app](https://storyforge-studio-lemon.vercel.app) and sign in with Google,
   Microsoft or your email.
2. Pick your organisation (your studio), or create one. Everyone in the organisation can see its
   projects.

You land on **Home**: your projects, **Needs my review**, and the team's recent activity.

### 2. Create a project and upload the planner

1. On Home, click **New project**.
2. Give it a name, drop in the Shot Planner PDF, and set a **budget cap** if you want one.
3. Click **Create project and read planner**.

### 3. Import: check what was read

FABLEON reads the PDF and checks its own counts against the planner's header: scenes, shots,
dialogue lines and running time. A green tick means it matches.

- Groups in the shots that are not in the cast table (for example "villagers") are suggested as
  extras.
- Anything marked **Check** is worth a look. If the reading went wrong, upload the PDF again.

### 4. Plan and Bible: confirm the story

Review the characters, places and shots that were found. Everything is editable here. When it
looks right, click **Approve plan and Bible**. This becomes the Production Bible that every image
is built from.

### 5. Library: approve the look

Click **Draw the library**. The style frame comes first, then each character, the expressions the
story needs, every place at each time of day, and the key props.

- Open any image to read its AI review, check by check.
- **Approve** each reference, or **Approve all passed** in one go.
- Already have character or location art? Upload it here instead of generating it.

### 6. Storyboards: one board per scene

Click **Draw storyboards**. The first scene is drawn first so its look carries into the others.

- Open a panel to see its AI review: each check says **what is wrong** and gives a **suggested
  change**.
- **Fix all** redraws the panel once, fixing every problem the review found.
- To change one detail, pick the dashed-box tool, drag over the area, describe the change and
  click **Redraw area**. Only that box changes.
- Every version is kept: go back to an earlier one at any time, free.
- Happy with a panel the AI still flags? **Approve panel** anyway (you confirm first).
- When the scene is right, click **Approve** for that board.

### 7. Keyframe run: see the cost first

Click **Plan the keyframe run**. You see how many keyframes will be drawn, the cost and the time,
before anything starts. Choose scene by scene (recommended) and click **Start the run**.

### 8. Run monitor: watch it work

Progress, thumbnails and an activity feed for each scene. The run pauses after each scene for
your approval; click **Continue the run** to go on. You can close the tab: it keeps going, and you
get a notification when it needs you.

### 9. Review keyframes: final images

- Click **Compare** to see a keyframe next to its approved storyboard panel.
- Fix a detail with the dashed-box tool, or use **Fix all**.
- **Approve keyframe**, **Approve all passed** for a scene, or **Accept anyway…** with a reason.

### 10. Animatic: play the film

Choose a scene and press **Play**: the keyframes run at the planner's timing, with subtitles.
Click **Comment at this moment** to leave a note on the timeline.

### 11. Export: download everything

Click **Build the export**. It takes about 20 seconds and costs nothing. Then click **Download
ZIP**:

| In the ZIP                           | What it is                                                      |
| ------------------------------------ | --------------------------------------------------------------- |
| `library/`                           | Approved style frame, characters, expressions, places and props |
| `storyboards/`                       | One board per scene, with review notes                          |
| `keyframes/`                         | The approved keyframe for every shot                            |
| `subtitles/`                         | One subtitle file per scene                                     |
| `usage-log.csv`, `cost-per-shot.csv` | Every AI call, and what each shot cost                          |
| `README.txt`                         | What is included, and anything left out                         |

You can also send the export to the voice or video team from the same screen.

### Working with your team

- **Comments:** comment on an area of any image, a pin, or a moment in the animatic, and
  @mention people. They get a notification with a link to the exact spot.
- **Settings** (below the nine steps): rename the project, change the budget cap, give people
  roles (editor, reviewer, viewer), or delete the project.
- **What the AI has learned:** mistakes found in reviews and your own changes are remembered, so
  later images avoid them. You can remove a rule or add your own.
- **Spend:** the left rail always shows what the project has spent against its cap.

### If something looks stuck

- **A step stopped:** it shows a **Resume** button (for example **Resume run**). Work already done
  is kept.
- **A redraw or export takes more than a minute:** refresh the page. It keeps running in the
  background, and the screen updates when it finishes.

## For developers

Brief and plan: [docs/KICKOFF.md](docs/KICKOFF.md). Decisions: [docs/adr/](docs/adr/). Progress:
[docs/PROGRESS.md](docs/PROGRESS.md).

### Run it locally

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

### Commands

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

### Models it calls

All model and GPU calls go through `packages/gateway`, which checks the budget, uses the cache,
rate-limits, retries transient errors and writes one `usage_log` row per call.

| Model                    | Used for                                                                                      | Steps in the usage log                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `gpt-6.2-sol`            | Reading the planner, writing the Bible, every AI review, finding the area a change belongs to | `plan parse`, `bible write`, `library review`, `storyboard review`, `keyframe review`, `panel locate`, `keyframe locate`, `library caption`                  |
| `gpt-image-2.6-sunburst` | Library references, storyboard panels, keyframes, and their fixes (edits and area patches)    | `library draft`, `library fix`, `library lock`, `storyboard panel`, `panel fix`, `panel patch`, `keyframe`, `keyframe end`, `keyframe fix`, `keyframe patch` |
| Modal identity scorer    | OWLv2 + DINOv2 identity score for keyframes. Not configured in the hackathon build (ADR-0003) | none yet                                                                                                                                                     |

Boards, captions, masks, crops, subtitles, review-note PDFs and the export ZIP are made in code:
they never call a model and cost nothing.

### Where keys go

Never commit keys. Only `.env.example` files with empty values are in the repo.

| File or place                             | Holds                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `.env` (repo root)                        | Server values for API and worker: OpenAI, database, Redis, R2, Temporal, Modal, email (Resend), Slack, Sentry, `TRACK_WEBHOOK_SECRET` |
| `apps/web/.env.local`                     | Browser-safe values only (`NEXT_PUBLIC_*`) and the Clerk secret for the web server                                                    |
| Railway / Vercel / Modal / GitHub Actions | The same names, deployed values                                                                                                       |

The OpenAI key is read only by the worker. Full account setup: [docs/03-accounts-env-setup.md](docs/03-accounts-env-setup.md).

Hosted Postgres is Railway (ADR-0005). After the first migration on a hosted database, give the
runtime role a login (ADR-0002): `STORYFORGE_APP_DB_PASSWORD=<from vault> pnpm db:app-role`.

### Live deploy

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

### Export and hand-off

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

### Layout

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
