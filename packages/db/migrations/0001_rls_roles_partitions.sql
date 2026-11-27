-- Tenant isolation, the runtime role, ledger partitions. See docs/adr/0002-tenant-isolation.md.
--
-- Two roles:
--   owner (DATABASE_URL_UNPOOLED)  runs migrations, owns tables and SECURITY DEFINER functions.
--   storyforge_app (DATABASE_URL)  runtime role for API and workers. No BYPASSRLS, not the owner,
--                                   so every tenant table is filtered by row-level security.
-- After this migration on a hosted database, give the role a login once (value from the vault):
--   ALTER ROLE storyforge_app WITH LOGIN PASSWORD '<from vault>';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'storyforge_app') THEN
    CREATE ROLE storyforge_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint

-- The tenant of the current transaction, set by withTenant() with SET LOCAL. NULL when unset,
-- and NULL never equals a tenant_id, so a missing context returns no rows.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'organization','member','project','project_member','plan','bible_file','asset','asset_version',
    'scene','shot','panel_version','board_version','keyframe_run','keyframe','review','batch_job',
    'approval','comment_thread','comment','notification','notification_preference',
    'push_subscription','usage_log','job','export','webhook_endpoint','webhook_delivery','audit_event'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO storyforge_app '
      'USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END
$$;
--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO storyforge_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO storyforge_app;
--> statement-breakpoint
-- Ledgers and audit trails are append-only for the runtime role.
REVOKE UPDATE, DELETE ON usage_log, approval, audit_event FROM storyforge_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_tenant() TO storyforge_app;
--> statement-breakpoint

-- Clerk organisation ID -> tenant ID, for request authentication before a tenant context exists.
-- Returns only the ID, never other tenants' data.
CREATE OR REPLACE FUNCTION app_resolve_tenant(p_clerk_org_id text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT id FROM organization WHERE clerk_org_id = p_clerk_org_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_resolve_tenant(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_resolve_tenant(text) TO storyforge_app;
--> statement-breakpoint

-- Total settled spend on the shared model key across tenants, for the global budget guard.
-- Returns one number; no rows cross the tenant boundary.
CREATE OR REPLACE FUNCTION app_global_spend_micros() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT coalesce(sum(cost_micros), 0)::bigint FROM usage_log $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_global_spend_micros() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_global_spend_micros() TO storyforge_app;
--> statement-breakpoint

-- Monthly ledger partitions. Partitions are reachable only through the parent table, where RLS
-- applies; the runtime role gets no direct privileges on them.
CREATE OR REPLACE FUNCTION app_ensure_usage_log_partitions(p_from date, p_months int) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  m date;
  part text;
BEGIN
  FOR i IN 0 .. p_months - 1 LOOP
    m := (date_trunc('month', p_from) + make_interval(months => i))::date;
    part := format('usage_log_y%sm%s', to_char(m, 'YYYY'), to_char(m, 'MM'));
    IF to_regclass(part) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE %I PARTITION OF usage_log FOR VALUES FROM (%L) TO (%L)',
        part, m, (m + interval '1 month')::date);
      EXECUTE format('REVOKE ALL ON %I FROM storyforge_app', part);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_ensure_usage_log_partitions(date, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_ensure_usage_log_partitions(date, int) TO storyforge_app;
--> statement-breakpoint

-- Catch-all so an insert never fails if a monthly partition is late. Moved out by maintenance.
CREATE TABLE IF NOT EXISTS usage_log_default PARTITION OF usage_log DEFAULT;
--> statement-breakpoint
REVOKE ALL ON usage_log_default FROM storyforge_app;
--> statement-breakpoint
SELECT app_ensure_usage_log_partitions((now() - interval '1 month')::date, 15);
