# StoryForge: Production Stack, DevOps & Hosting

Nov 27, 2026 · @Hassim

## In short

One TypeScript codebase on managed services: Vercel for the web app, AWS Mumbai for the API and workers, Temporal Cloud for durable workflows, Cloudflare R2 for images, Modal for the one GPU job, and OpenAI behind a single gateway. The same code runs this weekend on free tiers and in production on Terraform-managed AWS.

- **Cost efficiency.** Draft at low quality, render high only after approval, run keyframes on the OpenAI Batch API at half price, never pay twice for the same image (content-addressed cache), cap retries at 2, and serve images from R2, which charges no egress. The sample film should cost about $7.30 in model spend, roughly $0.38 per approved keyframe (assumed rates, confirm at kick-off).
- **Cloud platforms.** AWS ap-south-1 (Mumbai) for compute, database and secrets; Cloudflare for storage, CDN and edge security; Temporal Cloud for orchestration; Modal for GPU scoring; Vercel for the frontend.
- **Hosting plan.** Hackathon: Vercel + Railway + Neon + Upstash + R2 + Temporal, almost all on free tiers. Production v1: ECS Fargate, RDS Postgres, ElastiCache, all in Terraform. Scale: Aurora, autoscaled worker pools per queue, multi-region read paths.
- **Key libraries.** Next.js, Fastify, Zod, OpenAI SDK, Temporal TypeScript SDK, Drizzle, sharp, Satori, pdfjs, OpenTelemetry, Sentry and Langfuse; on Modal, PyTorch with DINOv2 for identity scoring.

## The stack by layer

Every choice is a managed service with a clear exit: we buy reliability where it is cheap and keep our own code in plain TypeScript containers that can move clouds.

| Layer | Choice | Why | Alternative |
| --- | --- | --- | --- |
| Frontend | Next.js + TypeScript, Tailwind, shadcn/ui, TanStack Query | Fast to build, SSE friendly, types shared with the API | Vite SPA |
| Web hosting | Vercel | Preview deploy per pull request, global edge, no ops | CloudFront + ECS |
| API | Node.js + Fastify + Zod | Schema-first, fast, same language as the web app | NestJS |
| Auth | Clerk with organisations; WorkOS for enterprise SSO later | Multi-tenant orgs out of the box | Auth.js, Cognito |
| Workflows | Temporal Cloud + TypeScript SDK | Durable overnight runs, approvals as signals, retries and timers built in | Inngest, AWS Step Functions |
| Compute | AWS ECS Fargate: API service + one service per worker pool | Containers without cluster ops, autoscale per pool | Cloud Run, EKS once services grow |
| Database | Postgres: RDS, then Aurora Serverless v2; Drizzle ORM | Relational ledger and approvals, JSONB for Bible files | Neon |
| Cache and pub/sub | Redis (ElastiCache Valkey) | Image cache index, SSE fan-out, rate-limit buckets | Upstash |
| Object storage | Cloudflare R2 + Cloudflare CDN | No egress fees on an image-heavy product | S3 + CloudFront |
| Models | OpenAI gpt-6.2-sol and gpt-image-2.6-sunburst, sync and Batch API | Mandated by the brief; Batch halves overnight cost | Provider abstraction in the gateway |
| GPU | Modal | Per-second billing, scales to zero, Python for DINOv2 scoring | AWS GPU instances |
| Notifications | Resend for email, Web Push, Slack webhooks | Simple APIs, good deliverability | AWS SES, Novu |
| Secrets | AWS Secrets Manager; Doppler for local dev | Keys never in code, rotation supported | Vault |
| Infrastructure as code | Terraform | Repeatable environments, reviewable changes | Pulumi |
| CI/CD | GitHub Actions, images in Amazon ECR | Tests, evals and deploys on every merge | GitLab CI |
| Observability | OpenTelemetry to Grafana Cloud, Sentry, Langfuse | Traces from click to model call, errors, prompt and cost tracing | Datadog |
| Edge security | Cloudflare WAF and rate limiting | Bot and abuse protection before the API | AWS WAF |
| Product analytics | PostHog | Funnels, feature flags, session replay | Amplitude |

## Cloud and hosting plan

Three stages, one codebase. Each move up is a configuration and Terraform change, not a rewrite.

| Component | Hackathon (this weekend) | Production v1 | Scale |
| --- | --- | --- | --- |
| Web app | Vercel Hobby | Vercel Pro | Vercel Enterprise or CloudFront |
| API | Railway service | ECS Fargate, 2+ tasks behind an ALB, Mumbai | Autoscaled on CPU and request count, multi-AZ |
| Worker pools | Railway services (text, image, review, compose) | One Fargate service per pool | Autoscaled on Temporal task-queue backlog |
| Workflows | Temporal Cloud trial, or the Temporal dev server in a container | Temporal Cloud namespace | Namespace per region |
| Postgres | Neon free tier | RDS Postgres, Multi-AZ, point-in-time recovery | Aurora Serverless v2 + read replicas, ledger partitioned by month |
| Redis | Upstash free tier | ElastiCache (Valkey) | Clustered |
| Images and exports | Cloudflare R2 free tier | R2 + CDN, lifecycle rule expiring drafts at 30 days | Same |
| GPU scoring | Modal, inside the $30 credit | Modal | Modal with reserved concurrency |
| Secrets | Host environment variables, .env in .gitignore | AWS Secrets Manager | Same, with rotation |
| Deploys | git push to deploy | GitHub Actions, Terraform, blue/green | Plus canary releases |
| Infra cost per month (approximate) | $0 to $20 | $400 to $700 before model spend | Grows with usage, not with idle time |

**Why AWS Mumbai.** The team and first customers are in India, latency to OpenAI is not the bottleneck (image calls take seconds either way), and it keeps Indian customer data in-country if a client asks. Adding a second region later is a Terraform module, not a migration.

**Why not Kubernetes yet.** ECS Fargate gives per-pool autoscaling with no cluster to run. EKS starts to pay off at dozens of services or when we need GPU nodes of our own; neither is true for v1.

**Limits to plan around.** OpenAI rate limits are per organisation, and Batch jobs share a separate queued-token limit, so the gateway schedules per key and the production setup uses a key pool. Batch files cap at 200 MB, which is why references go in as file IDs or URLs, never inline.

## External libraries

TypeScript everywhere except the GPU scorer, which is a small Python function on Modal. Every library below is widely used, actively maintained and MIT, Apache or similarly licensed; pin exact versions in the lockfile.

| Area | Packages | Used for |
| --- | --- | --- |
| UI | next, react, tailwindcss, shadcn/ui (Radix), @tanstack/react-query, zustand, sonner | App shell, data fetching, local state, toasts |
| UI: review screens | yet-another-react-lightbox, react-compare-slider, react-hook-form | Keyframe gallery, panel vs keyframe slider, one-line fix forms |
| API | fastify, @fastify/rate-limit, @fastify/helmet, zod | HTTP layer, abuse limits, security headers, schemas shared with the UI |
| Auth | @clerk/nextjs, @clerk/fastify | Users, organisations (tenants), sessions |
| Models | openai (Node SDK) | Sync calls, Files API uploads, Batch API submit and results |
| Workflows | @temporalio/client, @temporalio/worker, @temporalio/workflow, @temporalio/activity | Library, Storyboard and Keyframe-run workflows |
| Data | drizzle-orm, drizzle-kit, pg, ioredis | Postgres access and migrations, Redis cache and pub/sub |
| Storage | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner | R2 and S3 uploads, downloads and presigned URLs |
| Documents | pdfjs-dist | Shot Planner text extraction |
| Images | sharp, satori, @resvg/resvg-js, archiver | Crops to 16:9, board grids, caption typography, ZIP exports |
| Concurrency and hashing | p-limit, node:crypto (SHA-256) | Live-lane concurrency caps, content-addressed cache keys |
| Notifications | resend, web-push, @slack/webhook | Run finished, needs you, budget warnings |
| Observability | pino, @opentelemetry/sdk-node, @sentry/node, @sentry/nextjs, langfuse | Logs, traces, errors, prompt and cost tracing |
| Testing | vitest, playwright, msw | Unit tests, end-to-end flows, mocked OpenAI in CI |
| GPU scorer (Python on Modal) | modal, torch, transformers (DINOv2, OWLv2), pillow, numpy | Find each character in a keyframe, crop it, score similarity to its reference |
| Optional quality metric | pyiqa | No-reference sharpness and artefact score as a second technical check |

**How the identity scorer works.** OWLv2 finds "boy", "old woman", "man with beard", "wolf" boxes in the keyframe; each crop is embedded with DINOv2 and compared to the same character's approved reference. A similarity below the threshold, tuned on the S01 pilot, is a hard fail. It is cheap, deterministic, and catches drift the vision model sometimes forgives.

## DevOps

Four environments, one pipeline, and a quality gate that runs the sample film so a prompt change cannot quietly make Theo drift.

**Environments**

| Environment | What runs | Purpose |
| --- | --- | --- |
| Local | Docker Compose: Postgres, Redis, Temporal dev server, MinIO; OpenAI mocked or live with a dev key | Fast inner loop |
| Preview | Vercel preview per pull request against the staging backend | Review UI changes before merge |
| Staging | Full AWS stack, small sizes, separate OpenAI key with a low budget cap | Integration tests and the eval suite |
| Production | Full AWS stack, Multi-AZ, key pool, alerts on | Customers |

**Pipeline on every merge to main**

1. Lint, type-check, unit tests (vitest), dependency and container scan (Dependabot, Trivy).
2. Build Docker images for the API and each worker pool; push to ECR with the commit SHA as the tag.
3. Database migrations with drizzle-kit, always expand then contract, so old and new code can run side by side.
4. Deploy to staging with Terraform and ECS; run Playwright end-to-end tests.
5. **Eval gate:** run the sample Shot Planner through library, S01 board and 3 keyframes at low quality; fail the deploy if review pass rate or identity score drops below the last release, or cost per keyframe rises more than 15%.
6. Blue/green deploy to production; Temporal worker versioning so running overnight workflows finish on the code they started with.

**Observability and alerts**

- Traces from button click through API, workflow, activity, gateway and OpenAI call (OpenTelemetry), errors in Sentry, prompts and per-call cost in Langfuse.
- Dashboards: runs in progress, review pass rate, approved-panel yield, cost per approved keyframe, Batch queue time.
- Alerts: budget burn above plan, items stuck in Needs you, dead-lettered jobs, Batch expiries, API p95 latency above 500 ms, error rate above 1%.

**Security**

- Least-privilege IAM per service; only the gateway's task role can read the OpenAI key.
- Tenant isolation with tenant\_id on every row and Postgres row-level security.
- Presigned URLs that expire in minutes; uploads checked for type, size and a single readable image.
- Shot Planner text is treated as data, never as instructions; the Bible writer strips anything that looks like a prompt directive.
- Cloudflare WAF and rate limits in front, security headers on every response, audit log of every approval.

**Backups and recovery**

- RDS point-in-time recovery; R2 object versioning on approved references and keyframes; Temporal keeps workflow history for the retention window.
- Targets for v1: lose at most 5 minutes of data, recover within 1 hour. Restore is rehearsed in staging once a quarter.

## Cost efficiency

Model spend dominates, and images dominate model spend, so the biggest levers are when we render at high quality and which lane we render in. On the sample film, moving keyframes from Live to Overnight takes that step from about $6.40 to about $3.20 (assumed rates).

**Model spend levers**

| Lever | Effect | Where it applies |
| --- | --- | --- |
| Overnight lane on the OpenAI Batch API | Half price on every call in the run | Keyframe generation, agent reviews, bulk library jobs |
| Low quality until approved | High quality only for locked references and keyframes | Library candidates, storyboard panels |
| Content-addressed cache | Reverts, re-exports and identical re-runs cost nothing | Every image call |
| Edit instead of regenerate | Fixes keep composition and identity, so fewer retries | Panel and keyframe fixes |
| Retry cap of 2 plus budget guard | No runaway loops; hard stop at 90% of budget | Gateway, every loop |
| Small Bible files, prompt caching, low-detail review images | Fewer tokens per call | Prompts and reviews |
| Numeric identity score on Modal | Catches drift without an extra vision call | Keyframe review |

**Infrastructure levers**

- Cloudflare R2 has no egress fees, which matters most for an image product where every gallery view is a download.
- Worker pools run on Fargate Spot and ARM (Graviton) where possible; Temporal retries any activity interrupted by a Spot reclaim, so interruptions cost time, not correctness.
- Modal and the worker pools scale to near zero when no runs are active; overnight runs share capacity instead of reserving it.
- Drafts expire after 30 days; only approved references and keyframes are kept long term.

**The one number to watch.** Cost per approved keyframe, retries and allocated library cost included. It is on the dashboard, in cost-per-shot.csv, and in the eval gate, so every prompt or model change is judged on it.

## Sources

- Companion plan and architecture: Doc
- [OpenAI Batch API guide](https://developers.openai.com/api/docs/guides/batch.md): 50% discount, 24-hour window, image generation and edit endpoints, 200 MB file and 50,000 request limits, gpt-image-2.5-sunburst batch support.
- Track 02 brief and the sample Shot Planner (project files).
- Infra cost bands and AWS discounts are approximate, from general knowledge; confirm with the AWS, Temporal Cloud and Vercel pricing calculators before committing.
