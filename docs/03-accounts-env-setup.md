# StoryForge: Accounts, API Keys & Env Setup Guide

Nov 27, 2026 · @Hassim

## Setup tracker

Fifteen services, all on free tiers or trial credit for the hackathon, about 90 minutes end to end if done in this order. Work top down: later services need values from earlier ones, and the **Must** rows are enough to run the whole pipeline.

| # | Service | What it unlocks | Free option | Env vars it produces | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | GitHub | Repo, CI, sign-in for Vercel and Railway | Free | none (Actions secrets only) | Must | Not started |
| 2 | OpenAI | Every text, vision and image call | Key provided by the hackathon, $50 cap | OPENAI\_API\_KEY | Must | Not started |
| 3 | Neon | Postgres database | Free tier | DATABASE\_URL, DATABASE\_URL\_UNPOOLED | Must | Not started |
| 4 | Upstash | Redis cache, pub/sub, rate limits | Free tier | REDIS\_URL | Must | Not started |
| 5 | Cloudflare R2 | Image and export storage | Free tier | R2\_ACCOUNT\_ID, R2\_ACCESS\_KEY\_ID, R2\_SECRET\_ACCESS\_KEY, R2\_BUCKET, R2\_PUBLIC\_BASE\_URL | Must | Not started |
| 6 | Temporal | Durable workflows | Free local dev server, or Temporal Cloud trial credit | TEMPORAL\_ADDRESS, TEMPORAL\_NAMESPACE, TEMPORAL\_API\_KEY | Must | Not started |
| 7 | Modal | GPU identity scorer | $30 monthly free credit | MODAL\_TOKEN\_ID, MODAL\_TOKEN\_SECRET, MODAL\_SCORER\_URL, MODAL\_SCORER\_SECRET | Should | Not started |
| 8 | Vercel | Web app hosting | Hobby plan | none (values are entered there) | Must | Not started |
| 9 | Railway | API and worker hosting | Trial credit | none (values are entered there) | Must | Not started |
| 10 | Clerk | Sign-in, organisations (tenants) | Free tier | NEXT\_PUBLIC\_CLERK\_PUBLISHABLE\_KEY, CLERK\_SECRET\_KEY | Should | Not started |
| 11 | Resend | Email when a run finishes | Free tier | RESEND\_API\_KEY, EMAIL\_FROM | Should | Not started |
| 12 | Slack | Run notifications in a channel | Free | SLACK\_WEBHOOK\_URL | Nice | Not started |
| 13 | Web Push (no account) | Browser notifications | Free | NEXT\_PUBLIC\_VAPID\_PUBLIC\_KEY, VAPID\_PRIVATE\_KEY, VAPID\_SUBJECT | Nice | Not started |
| 14 | Sentry | Error tracking | Free developer plan | SENTRY\_DSN, NEXT\_PUBLIC\_SENTRY\_DSN, SENTRY\_AUTH\_TOKEN | Nice | Not started |
| 15 | Langfuse | Prompt, trace and cost tracking | Free cloud plan | LANGFUSE\_PUBLIC\_KEY, LANGFUSE\_SECRET\_KEY, LANGFUSE\_BASE\_URL | Nice | Not started |

Free-tier limits change often; check each provider's pricing page when you sign up. Use one shared team email (for example a GyanMatrix group address) as the owner on every account so nothing is locked to one person's login.

## Ground rules for keys and secrets

The brief requires keys to stay private and never be committed (Rule 03), so these rules apply from the first minute.

1. **Never commit a real value.** Commit only `.env.example` with empty values. Add `.env`, `.env.local` and `.env.*.local` to `.gitignore` before the first commit, and install a pre-commit secret scanner (gitleaks) so a slip is caught locally.
2. **One keeper, one vault.** One person creates each account and stores every value in a shared password manager vault (Bitwarden or 1Password). Teammates copy from the vault, never from chat, Slack, WhatsApp or screenshots.
3. **Server keys stay on the server.** Only variables prefixed `NEXT_PUBLIC_` reach the browser. The OpenAI key, R2 secret, database URL and every `*_SECRET` exist only in the API, the workers and Modal.
4. **Scope every token.** R2 token limited to one bucket, Railway and Vercel tokens limited to one project, Slack webhook limited to one channel.
5. **Separate dev and deployed values** where a service allows it (Clerk development vs production instance, Neon branches, a second R2 bucket).
6. **Rotate after Sunday.** Once results are announced, revoke and reissue every key that was used in the demo or shared with a teammate.

## 1. GitHub and the OpenAI key

**GitHub (repository and CI)**

1. Create a **private** repository named `storyforge`, under a GitHub organisation if the team has one.
2. Set up the monorepo folders before any secrets exist: `apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `modal/scorer`.
3. Commit `.gitignore` (with the env patterns from the rules above) and an empty `.env.example` as the very first commit.
4. Settings, then Code security: turn on **Secret scanning** and **Push protection**, plus Dependabot alerts.
5. Settings, then Branches: protect `main` (pull request required, status checks must pass).
6. Invite teammates with Write access. Everyone signs in to Vercel and Railway with this GitHub account so deploys connect without extra tokens.

**OpenAI (provided by the hackathon)**

The organisers issue the team key, limited to gpt-6.2-sol and gpt-image-2.6-sunburst with a $50 budget. You do not create this account; you store and protect the key.

1. Put the key in the vault the moment it arrives, labelled with the date and who received it.
2. If you have access to the OpenAI dashboard for that project, check the usage limit and set an email alert at about $35.
3. Add these to the API and worker env files:

```markdown
OPENAI_API_KEY=sk-...            # server only, never NEXT_PUBLIC_
OPENAI_TEXT_MODEL=gpt-6.2-sol
OPENAI_IMAGE_MODEL=gpt-image-2.6-sunburst
OPENAI_PROJECT_ID=               # optional, only if the organisers give one
BUDGET_CAP_USD=50
BUDGET_HARD_STOP_PCT=90
```

4. First test (also tells you the key works and which models it can see):

```markdown
curl https://api.openai.com/v1/models -H "Authorization: Bearer $OPENAI_API_KEY"
```

5. Kick-off spike: generate one low-quality 16:9 test image with two reference images attached, and submit a one-line Batch job for the image model. The results decide the reference limit, the output size and whether the Overnight lane can carry images.

## 2. Data: Neon, Upstash, Cloudflare R2

**Neon (Postgres)**

1. Go to neon.tech and sign in with GitHub.
2. Create a project named `storyforge`. Pick the Asia Pacific region closest to you (Singapore if Mumbai is not listed).
3. Click **Connect** on the project dashboard. Copy two strings: the **pooled** connection string (host contains `-pooler`) and the **direct** one.
4. Create a branch named `dev` for local work, so experiments never touch the demo database.

```markdown
DATABASE_URL=postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/storyforge?sslmode=require   # app
DATABASE_URL_UNPOOLED=postgresql://user:pass@ep-xxx.region.aws.neon.tech/storyforge?sslmode=require # migrations
```

**Upstash (Redis)**

1. Go to console.upstash.com and sign in with GitHub.
2. Redis, then Create database: name `storyforge`, the region nearest your Railway region, TLS on.
3. On the database page copy the **TCP** connection URL that starts with `rediss://` (we use ioredis). Ignore the REST URL and token.

```markdown
REDIS_URL=rediss://default:password@xxx.upstash.io:6379
```

**Cloudflare R2 (images and exports)**

1. Sign up at dash.cloudflare.com. Enabling R2 asks for a payment method even on the free tier; nothing is charged inside the free allowance.
2. R2 Object Storage, then Create bucket: `storyforge-dev` (and later `storyforge-prod`). Keep it **private**; the app hands out short-lived presigned URLs.
3. Copy the **Account ID** from the R2 overview page.
4. Manage R2 API Tokens, then Create API token: permission **Object Read & Write**, applied to `storyforge-dev` only. Copy the **Access Key ID** and **Secret Access Key** immediately; the secret is shown once.
5. Bucket Settings, then CORS policy: allow your local and Vercel origins to upload directly from the browser.

```markdown
[
  { "AllowedOrigins": ["http://localhost:3000", "https://storyforge.vercel.app"],
    "AllowedMethods": ["GET", "PUT"], "AllowedHeaders": ["*"], "MaxAgeSeconds": 3600 }
]
```

```markdown
R2_ACCOUNT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_ACCESS_KEY_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_SECRET_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_BUCKET=storyforge-dev
R2_ENDPOINT=https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com
R2_PUBLIC_BASE_URL=          # leave empty; set only if you attach a custom domain for public reads
```

The AWS S3 SDK talks to R2 with region `auto` and the endpoint above, so the same storage code works on S3 in production.

## 3. Workflows and GPU: Temporal and Modal

**Temporal, option A: local dev server (for laptops, zero cost)**

1. Install the Temporal CLI: `brew install temporal` on macOS, or `curl -sSf https://temporal.download/cli.sh | sh` on Linux and WSL.
2. Run `temporal server start-dev --db-filename ./temporal.db`. Workflows survive restarts because state is kept in that file.
3. The server listens on `localhost:7233`; the web UI is at `http://localhost:8233`.

```markdown
TEMPORAL_ADDRESS=localhost:7233
TEMPORAL_NAMESPACE=default
TEMPORAL_API_KEY=
TEMPORAL_TLS=false
TEMPORAL_TASK_QUEUE_PREFIX=storyforge
```

**Temporal, option B: Temporal Cloud (for the deployed demo and overnight runs)**

1. Sign up at cloud.temporal.io; new accounts get trial credit.
2. Create a namespace `storyforge-dev`, choose the AWS region nearest your workers, and pick **API key** authentication.
3. Settings, then API Keys: create a key for a service account (not your personal user) and copy it once.
4. On the namespace page copy the **gRPC endpoint** and the full **namespace ID** (it ends with your account ID).

```markdown
TEMPORAL_ADDRESS=<region>.aws.api.temporal.io:7233
TEMPORAL_NAMESPACE=storyforge-dev.<account-id>
TEMPORAL_API_KEY=eyJ...
TEMPORAL_TLS=true
TEMPORAL_TASK_QUEUE_PREFIX=storyforge
```

Switching between A and B is only these env values; the code is identical.

**Modal (GPU identity scorer)**

1. Sign up at modal.com with GitHub. The Starter plan includes the $30 monthly credit the brief mentions.
2. On your machine: `pip install modal`, then `modal setup`. This opens the browser and saves a token to `~/.modal.toml`.
3. For CI deploys: Settings, then API Tokens, then New token. Save the ID and secret as GitHub Actions secrets.
4. Create the shared secret the API uses to call the scorer: run `openssl rand -hex 32`, then `modal secret create storyforge-scorer SCORER_SECRET=<that value>`.
5. Deploy: `modal deploy modal/scorer/app.py`. Copy the web endpoint URL it prints.
6. Model weights (DINOv2, OWLv2) download on the first cold start; the scorer caches them in a Modal Volume so later calls start fast.

```markdown
MODAL_TOKEN_ID=ak-...            # CI only, GitHub Actions secret
MODAL_TOKEN_SECRET=as-...        # CI only, GitHub Actions secret
MODAL_SCORER_URL=https://<workspace>--storyforge-scorer-score.modal.run
MODAL_SCORER_SECRET=<same value as SCORER_SECRET in the Modal secret>
```

## 4. Hosting: Vercel and Railway

Do these after sections 1 to 3, because both dashboards need the values you collected there.

**Railway (API and workers), first, because the web app needs the API URL**

1. Go to railway.com and sign in with GitHub. New accounts start on trial credit; the Hobby plan is a small monthly fee if the trial runs out.
2. New Project, then Deploy from GitHub repo, then pick `storyforge`.
3. Create two services from the same repo: `api` with root directory `apps/api`, and `worker` with root directory `apps/worker`.
4. Project Settings, then Shared Variables: paste every value both services need (OpenAI, database, Redis, R2, Temporal, Modal, Langfuse, Sentry) using the Raw Editor. In each service's Variables tab, reference them as `${{shared.OPENAI_API_KEY}}` and so on, so a key is changed in one place.
5. On the `api` service: Settings, then Networking, then **Generate Domain**. Copy it; it becomes `API_PUBLIC_URL` here and `NEXT_PUBLIC_API_URL` in Vercel.
6. For CI deploys later: Project Settings, then Tokens, create a project token and save it as the GitHub Actions secret `RAILWAY_TOKEN`.

**Vercel (web app)**

1. Go to vercel.com and sign in with GitHub (Hobby plan).
2. Add New, then Project, then import `storyforge`. Set **Root Directory** to `apps/web`; Next.js is detected automatically.
3. Before the first deploy, open Environment Variables and add the web values from section 7 for Production and Preview: Clerk keys, `NEXT_PUBLIC_API_URL`, the VAPID public key, the Sentry DSN.
4. Deploy. Copy the production domain (for example `storyforge.vercel.app`) and add it to the R2 CORS policy and to Clerk's allowed origins.
5. Optional for CI: Account Settings, then Tokens, create a token scoped to the team and save it as `VERCEL_TOKEN` in GitHub Actions.

```markdown
# Railway, api service
API_PUBLIC_URL=https://storyforge-api.up.railway.app
WEB_APP_URL=https://storyforge.vercel.app      # used for CORS and email links

# Vercel, web app
NEXT_PUBLIC_API_URL=https://storyforge-api.up.railway.app
```

## 5. Auth and notifications: Clerk, Resend, Slack, Web Push

**Clerk (sign-in and tenants)**

1. Go to dashboard.clerk.com and create an application named `StoryForge`, with Email and Google as sign-in options.
2. Configure, then Organizations: turn Organizations **on**. Each organisation is a tenant in our data model.
3. API Keys page: copy the **Publishable key** (`pk_test_...`) and the **Secret key** (`sk_test_...`).
4. Add `http://localhost:3000` and your Vercel domain to the allowed origins.
5. These are development keys. For a real launch, create the production instance on your own domain and swap in the `pk_live` and `sk_live` keys.

```markdown
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...   # web (browser safe)
CLERK_SECRET_KEY=sk_test_...                    # web server and api only
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
```

**Resend (email when a run finishes)**

1. Sign up at resend.com; API Keys, then Create API key with **Sending access** only.
2. Without a verified domain you can only send from `onboarding@resend.dev` to your own account email, which is enough for local testing.
3. To email teammates or judges: Domains, then Add domain (for example `mail.gyanmatrix.com`), add the DNS records Resend shows at your DNS provider, and wait for Verified.

```markdown
RESEND_API_KEY=re_...
EMAIL_FROM=StoryForge <runs@mail.gyanmatrix.com>
```

**Slack (run notifications in a channel)**

1. Go to api.slack.com/apps, then Create New App, From scratch, and pick your workspace.
2. Incoming Webhooks: switch on, then **Add New Webhook to Workspace** and choose a channel such as `#storyforge-runs`.
3. Copy the webhook URL. Anyone with it can post to the channel, so it is a secret.

```markdown
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/T000/B000/xxxx
```

**Web Push (browser notifications, no account needed)**

1. Run `npx web-push generate-vapid-keys` once and store both keys in the vault.
2. The public key goes to the web app; the private key stays on the API.

```markdown
NEXT_PUBLIC_VAPID_PUBLIC_KEY=BPx...
VAPID_PRIVATE_KEY=xxxx           # api only
VAPID_SUBJECT=mailto:team@gyanmatrix.com
```

## 6. Observability: Sentry and Langfuse

Both are optional for the demo but cheap to add early, and they make debugging a failed overnight run far faster.

**Sentry (errors)**

1. Sign up at sentry.io on the free Developer plan and create an organisation.
2. Create two projects: `storyforge-web` (platform Next.js) and `storyforge-api` (platform Node.js). Workers report into the API project with a `service` tag.
3. Each project's Settings, then Client Keys (DSN): copy the DSN.
4. In `apps/web`, `npx @sentry/wizard@latest -i nextjs` wires up the config files.
5. For readable stack traces in production: Settings, then Auth Tokens, create an organisation token with release permissions. Use it only in CI and Vercel, never locally committed.

```markdown
NEXT_PUBLIC_SENTRY_DSN=https://xxx@oXXX.ingest.sentry.io/web-project-id
SENTRY_DSN=https://xxx@oXXX.ingest.sentry.io/api-project-id
SENTRY_AUTH_TOKEN=sntrys_...     # CI and Vercel only
SENTRY_ORG=gyanmatrix
SENTRY_PROJECT=storyforge-web
```

**Langfuse (prompts, traces, cost per call)**

1. Sign up at cloud.langfuse.com (EU) or us.cloud.langfuse.com (US). Create an organisation and a project named `storyforge`.
2. Project Settings, then API Keys, then Create: copy the public key (`pk-lf-...`) and secret key (`sk-lf-...`).
3. Optional: under Models, add gpt-6.2-sol and gpt-image-2.6-sunburst with the kick-off prices so Langfuse's cost view matches our usage log. The usage log stays the source of truth for the brief.

```markdown
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

Older Langfuse SDK versions read `LANGFUSE_HOST` or `LANGFUSE_BASEURL` instead of `LANGFUSE_BASE_URL`; check the version you install and set the name it expects.

## 7. The env files: where every value goes

Two env files in the repo (examples only, committed empty), plus three places outside it. The API and workers share one server file; the web app has its own, and only `NEXT_PUBLIC_` values ever reach a browser.

| Where | Used by | Holds |
| --- | --- | --- |
| `.env` (repo root, from `.env.example`) | API and all worker pools, locally | Every server secret: OpenAI, database, Redis, R2, Temporal, Modal, email, Slack, push, observability |
| `apps/web/.env.local` | Next.js app, locally | Clerk keys, API URL, VAPID public key, Sentry DSN |
| Railway shared variables | Deployed API and workers | Same keys as the root `.env`, deployed values |
| Vercel environment variables | Deployed web app | Same keys as `apps/web/.env.local`, deployed values |
| Modal secret `storyforge-scorer` | GPU scorer | `SCORER_SECRET` |
| GitHub Actions secrets | CI and deploys | `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET`, `RAILWAY_TOKEN`, `VERCEL_TOKEN`, `SENTRY_AUTH_TOKEN` |

**`.env.example` (repo root: API and workers)**

```markdown
# --- App ---
APP_ENV=development                  # development | staging | production
LOG_LEVEL=info
API_PORT=4000
API_PUBLIC_URL=http://localhost:4000
WEB_APP_URL=http://localhost:3000

# --- OpenAI (hackathon key) ---
OPENAI_API_KEY=
OPENAI_TEXT_MODEL=gpt-6.2-sol
OPENAI_IMAGE_MODEL=gpt-image-2.6-sunburst
OPENAI_PROJECT_ID=

# --- Budget, retries, review thresholds ---
BUDGET_CAP_USD=50
BUDGET_WARN_PCT=70
BUDGET_HARD_STOP_PCT=90
AUTO_RETRY_MAX=2                     # brief Rule 04
REVIEW_PASS_SCORE=85
IDENTITY_SIMILARITY_MIN=             # set after tuning on the S01 pilot
DEFAULT_KEYFRAME_LANE=live           # live | overnight
LIVE_LANE_CONCURRENCY=4

# --- Database and cache ---
DATABASE_URL=
DATABASE_URL_UNPOOLED=
REDIS_URL=

# --- Storage (Cloudflare R2) ---
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=storyforge-dev
R2_ENDPOINT=
R2_PUBLIC_BASE_URL=

# --- Workflows (Temporal) ---
TEMPORAL_ADDRESS=localhost:7233
TEMPORAL_NAMESPACE=default
TEMPORAL_API_KEY=
TEMPORAL_TLS=false
TEMPORAL_TASK_QUEUE_PREFIX=storyforge

# --- GPU scorer (Modal) ---
MODAL_SCORER_URL=
MODAL_SCORER_SECRET=

# --- Auth (Clerk) ---
CLERK_SECRET_KEY=

# --- Notifications ---
RESEND_API_KEY=
EMAIL_FROM=
SLACK_WEBHOOK_URL=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=

# --- Observability ---
SENTRY_DSN=
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

**`apps/web/.env.example` (copy to `.env.local`)**

```markdown
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
NEXT_PUBLIC_SENTRY_DSN=
```

**Fail fast on a missing value.** The API, workers and web app each validate their env with a Zod schema at startup and refuse to boot, naming the missing variable, instead of failing halfway through an overnight run.

## 8. Smoke test: prove every key works before writing features

Run these once by hand, then wrap them in a `pnpm smoke` script that CI runs against staging. Each line should answer in seconds; a failure here costs minutes, a failure at 2 AM during an overnight run costs the demo.

```markdown
# Load the server env into the shell first
set -a; source .env; set +a

# 1. OpenAI: lists models the key can use
curl -s https://api.openai.com/v1/models -H "Authorization: Bearer $OPENAI_API_KEY" | head

# 2. Postgres: returns 1, then apply migrations
psql "$DATABASE_URL_UNPOOLED" -c "select 1"
pnpm drizzle-kit migrate

# 3. Redis: returns PONG
redis-cli -u "$REDIS_URL" --tls ping

# 4. R2: lists the bucket (empty is fine)
AWS_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY \
  aws s3 ls s3://$R2_BUCKET --endpoint-url "$R2_ENDPOINT" --region auto

# 5. Temporal: local server, or Cloud with the API key
temporal workflow list --address "$TEMPORAL_ADDRESS" --namespace "$TEMPORAL_NAMESPACE"
# Cloud: add  --tls --api-key "$TEMPORAL_API_KEY"

# 6. Modal scorer: health route returns ok
curl -s "$MODAL_SCORER_URL/health" -H "Authorization: Bearer $MODAL_SCORER_SECRET"

# 7. Slack: a message appears in the channel
curl -s -X POST -H 'Content-type: application/json' --data '{"text":"StoryForge smoke test"}' "$SLACK_WEBHOOK_URL"

# 8. Resend: an email arrives in your inbox
curl -s -X POST https://api.resend.com/emails -H "Authorization: Bearer $RESEND_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"from":"onboarding@resend.dev","to":"you@example.com","subject":"StoryForge smoke test","text":"ok"}'
```

Then three checks in the app itself:

- [ ] Sign in through Clerk locally and on the Vercel URL, and create an organisation.
- [ ] Hit the API's test-error route and see the error arrive in Sentry.
- [ ] Run one low-quality test image through the model gateway and confirm a row in `usage_log` with shot ID `SMOKE`, plus a matching trace in Langfuse.

## 9. Later, for production

None of this is needed for Sunday. When StoryForge moves to the production setup in Doc, these accounts and changes replace the free-tier ones; the env variable names stay the same, only the values and where they are stored change.

| Change | What to set up |
| --- | --- |
| AWS account (Mumbai, ap-south-1) | Root account locked with MFA, then IAM Identity Center users; separate staging and production accounts under AWS Organizations |
| Secrets | Move every server value into AWS Secrets Manager; ECS tasks read them at start, Railway and `.env` files are retired |
| Database and cache | RDS Postgres and ElastiCache replace Neon and Upstash: new `DATABASE_URL` and `REDIS_URL` only |
| OpenAI | Your own organisation and project keys (not the hackathon key), a key per environment, usage limits per project |
| Temporal Cloud | Paid namespace per environment, API keys bound to service accounts, key rotation on a schedule |
| Clerk | Production instance on your own domain, `pk_live` and `sk_live` keys |
| Resend | Verified sending domain with SPF, DKIM and DMARC |
| Monitoring | Grafana Cloud for OpenTelemetry metrics and traces alongside Sentry and Langfuse |
| Local secrets | Doppler (or 1Password CLI) to inject dev values, so no developer keeps a long-lived `.env` |

Rotate every hackathon key once results are out, whether or not you move to production.
