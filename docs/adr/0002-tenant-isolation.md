# ADR-0002: Tenant isolation with row-level security and two database roles

- Status: accepted
- Date: 2026-11-27

## Context
StoryForge is multi-tenant from day one (a Clerk organisation is a tenant). A missing `WHERE
tenant_id = ...` in one query must not leak another studio's work. Neon's owner role can bypass RLS.

## Decision
- Every tenant table has `tenant_id` and an RLS policy `tenant_id = app_current_tenant()`, scoped to
  the runtime role `storyforge_app`.
- `withTenant(db, tenantId, fn)` runs each unit of work in a transaction with
  `set_config('app.tenant_id', ..., true)` (SET LOCAL), so the setting never leaks across pooled
  connections. No tenant set means no rows.
- Two roles: the owner (`DATABASE_URL_UNPOOLED`) runs migrations; `storyforge_app` (`DATABASE_URL`)
  serves the API and workers. It is not superuser, has no BYPASSRLS and owns nothing.
- Cross-tenant needs go through narrow `SECURITY DEFINER` functions that return one value:
  `app_resolve_tenant(clerk_org_id)` and `app_global_spend_micros()`.
- `usage_log`, `approval` and `audit_event` are append-only for the runtime role. `usage_log` is
  partitioned by month; partitions are not directly readable by the runtime role.

## Consequences
- Tests in `packages/db/test/rls.test.ts` prove isolation, no leakage on pooled connections, append-only ledgers.
- Hosted setup needs one manual step after the first migration:
  `ALTER ROLE storyforge_app WITH LOGIN PASSWORD '<from vault>';` then point `DATABASE_URL` at it.
- Monthly partitions are created ahead by the migration and topped up by the worker on start; a
  default partition catches anything late.
