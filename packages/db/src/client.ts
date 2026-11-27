import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  /** Pool size per process. Keep small: the Neon/RDS pooler multiplexes across replicas. */
  max?: number;
  applicationName?: string;
  statementTimeoutMs?: number;
  /** Time allowed to open a connection. Hosted databases behind a TCP proxy can be slow to accept. */
  connectTimeoutMs?: number;
}

export function createDb(connectionString: string, opts: CreateDbOptions = {}): DbHandle {
  const pool = new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: opts.connectTimeoutMs ?? 20_000,
    application_name: opts.applicationName ?? "storyforge",
    statement_timeout: opts.statementTimeoutMs ?? 15_000,
  });
  const db = drizzle(pool, { schema, casing: "snake_case" });
  return { db, pool, close: () => pool.end() };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantContextError";
  }
}

/**
 * Run `fn` in a transaction scoped to one tenant. `SET LOCAL` (set_config with is_local=true)
 * ends with the transaction, so the setting never leaks to the next user of a pooled connection.
 * Row-level security policies read app.tenant_id; without it every tenant table returns no rows.
 */
export async function withTenant<T>(
  db: Database,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new TenantContextError("tenantId must be a UUID");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

/** Map a Clerk organisation ID to our tenant ID. Uses a SECURITY DEFINER function (migration 0001). */
export async function resolveTenantId(db: Database, clerkOrgId: string): Promise<string | null> {
  const res = await db.execute<{ tenant_id: string | null }>(
    sql`select app_resolve_tenant(${clerkOrgId}) as tenant_id`,
  );
  return res.rows[0]?.tenant_id ?? null;
}

/**
 * Retry an operation when the connection itself failed (timeout, reset, DNS). Query errors are
 * not retried. Used by CLIs that talk to a hosted database over the public internet.
 */
export async function withConnectRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  const transient = (err: unknown): boolean => {
    const e = (err as { cause?: unknown }).cause ?? err;
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string }).code ?? "";
    return /connection timeout|terminated unexpectedly|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN/i.test(
      msg + " " + code,
    );
  };
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts || !transient(err)) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** (i - 1)));
    }
  }
}
