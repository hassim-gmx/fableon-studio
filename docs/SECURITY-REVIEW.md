# Security review

Date: 28 Nov 2026. Scope: API, worker, web, data stores, CI. Method: automated checks that run on
every pull request, plus a manual pass over the items below.

## Automated, on every pull request

| Check | Where | Result |
| --- | --- | --- |
| Every API route refuses a request without credentials (walks all registered routes) | `apps/api/test/security.test.ts` | Pass: every non-public route answers 401 |
| No project route leaks another organisation's project (404, never 2xx or 5xx) | same | Pass on every `:projectId` route |
| Row-level security: the runtime role sees only its own tenant's rows, cannot bypass RLS | `packages/db/test` | Pass |
| Tenant isolation through the API on each feature (projects, comments, runs, keyframes, exports) | `apps/api/test/*` | Pass |
| Secrets never committed | gitleaks in CI | Pass |
| Container images: no unfixed critical or high vulnerabilities | Trivy in CI | Gate in place |
| Quality gate | `pnpm eval` in CI | 14 of 14 checks pass |

## Manual pass

| Area | Finding |
| --- | --- |
| Authentication | Clerk sessions on every route; organisations are tenants; members provisioned just in time. `AUTH_MODE=dev` is refused outside development and test by env validation. |
| Authorisation | Owner and editor rights checked on the server for every write (approve, redraw, run, export). Track webhooks: organisation admins only. |
| Tenancy | Every query runs inside `withTenant()` (`SET LOCAL`), on a runtime role with RLS forced. Unknown and foreign ids both return 404, so existence never leaks. |
| Uploads | Presigned PUT URLs for 15 minutes or less, per tenant and asset prefix; file type checked by magic bytes after upload; size limits before issuing a URL. |
| Downloads | Presigned GET URLs for 10 minutes; exports for 10 minutes on screen, 15 in webhooks. |
| Planner text | Treated as data: parsed into a schema, never executed or followed as instructions. |
| Model calls | Only through the gateway; budget guard, rate limits, retry cap of 2 (brief Rule 04); every call logged with its shot tag. |
| Webhooks out | HMAC-SHA256 signature with a timestamp; https only outside development; 15 s timeout; deliveries recorded. |
| Webhooks in (Clerk) | Svix signature verified; replays rejected. |
| Idempotency | Every mutation needs an Idempotency-Key; replays return the first result; double clicks cannot start two workflows. |
| Headers | Helmet: HSTS, nosniff, frame and referrer policies. Logs redact Authorization and cookies. |
| Rate limits | Per route group; live updates limited per user and capped per instance (503 beyond `SSE_MAX_STREAMS`). |
| Audit | Approvals and accept-anyway decisions are append-only rows; key milestones in the audit trail. |
| Backups | `pnpm db:restore-drill` restores a fresh dump into a throwaway Postgres and compares every table: pass (44 tables, 1,039 rows). |

## Dependency audit (`pnpm audit --prod`)

| Package | Severity | Used for | Action |
| --- | --- | --- | --- |
| `sharp` 0.34.5 | High (libvips, libheif, librsvg advisories) | Boards, masks, patches, uploaded images | Fixed: upgraded to 0.35.5 (approved 28 Nov). |
| `satori` 0.18.4 | Moderate (SVG escaping) | Board captions, review-note PDFs | Fixed: upgraded to 0.63.2 (approved 28 Nov); its `fflate` pinned to the patched 0.7.5 with a pnpm override. Review-note text widths made explicit for the new layout engine. |
| `postcss` (inside Next.js) | High and moderate | Build time only | Follows the next Next.js patch release. |
| `esbuild` (inside tooling) | Low | Development server only | No production exposure. |

## Container images

Base image moved from Node 22.14.0 to 22.23.5 with OS security updates, and npm and corepack
removed from the runtime images. Trivy (critical and high, fixable): API image 0 findings; worker
image 1, accepted by the project owner until 31 Dec 2026 in `.trivyignore` (aws-smithy-json in the
Temporal SDK's Rust lock file, reached only by AWS calls we do not make).

## Open items

- Upgrade the Temporal TypeScript SDK (clears the accepted worker image finding).

- Tracing with OpenTelemetry and prompt tracing with Langfuse are not wired (Sentry and request
  IDs are). Needs new dependencies and a Langfuse account.
- Modal identity scorer not configured; keyframes pass on the vision review alone (ADR-0003).
