import { eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle, resolveTenantId, withTenant } from "../src/client";
import { createJobRepository } from "../src/repositories/job";
import { createUsageLogRepository } from "../src/repositories/usage-log";
import { organization, project, usageLog } from "../src/schema/index";
import { TEST_APP_URL } from "./urls";

/** Drizzle wraps driver errors; the Postgres message is on `cause`. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    const cause = (err as { cause?: { message?: string } }).cause;
    return cause?.message ?? (err as Error).message;
  }
  throw new Error("expected the query to fail");
}

let app: DbHandle;
const A = uuidv7();
const B = uuidv7();

async function makeTenant(tenantId: string, name: string): Promise<string> {
  const projectId = uuidv7();
  await withTenant(app.db, tenantId, async (tx) => {
    await tx.insert(organization).values({
      id: tenantId,
      tenantId,
      clerkOrgId: `org_${name}_${tenantId}`,
      name,
      slug: `${name}-${tenantId}`,
    });
    await tx
      .insert(project)
      .values({ id: projectId, tenantId, name: `${name} film`, slug: `film-${projectId}` });
  });
  return projectId;
}

let projectA: string;
let projectB: string;

beforeAll(async () => {
  app = createDb(TEST_APP_URL, { max: 4 });
  projectA = await makeTenant(A, "alpha");
  projectB = await makeTenant(B, "bravo");
});
afterAll(async () => app.close());

describe("runtime role", () => {
  it("is not a superuser, cannot bypass RLS and does not own the tables", async () => {
    const res = await app.db.execute<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      owns: boolean;
    }>(sql`
      select r.rolsuper, r.rolbypassrls,
             exists(select 1 from pg_tables t where t.schemaname = 'public' and t.tableowner = current_user) as owns
      from pg_roles r where r.rolname = current_user`);
    expect(res.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owns: false });
  });
});

describe("tenant isolation", () => {
  it("shows a tenant only its own rows", async () => {
    const seenByA = await withTenant(app.db, A, (tx) =>
      tx.select({ id: project.id }).from(project),
    );
    expect(seenByA.map((r) => r.id)).toEqual([projectA]);
  });

  it("cannot read another tenant's row even by primary key", async () => {
    const rows = await withTenant(app.db, A, (tx) =>
      tx.select().from(project).where(eq(project.id, projectB)),
    );
    expect(rows).toHaveLength(0);
  });

  it("cannot write a row for another tenant", async () => {
    expect(
      await pgError(
        withTenant(app.db, A, (tx) =>
          tx.insert(project).values({ tenantId: B, name: "sneaky", slug: `sneaky-${uuidv7()}` }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("cannot update or delete another tenant's rows", async () => {
    const updated = await withTenant(app.db, A, (tx) =>
      tx
        .update(project)
        .set({ name: "hijacked" })
        .where(eq(project.id, projectB))
        .returning({ id: project.id }),
    );
    expect(updated).toHaveLength(0);
    const deleted = await withTenant(app.db, A, (tx) =>
      tx.delete(project).where(eq(project.id, projectB)).returning({ id: project.id }),
    );
    expect(deleted).toHaveLength(0);
  });

  it("returns nothing when no tenant is set", async () => {
    const rows = await app.db.select().from(project);
    expect(rows).toHaveLength(0);
  });

  it("does not leak the tenant setting to the next transaction on a pooled connection", async () => {
    const single = createDb(TEST_APP_URL, { max: 1 });
    try {
      await withTenant(single.db, A, (tx) => tx.select().from(project));
      const after = await single.db.select().from(project);
      expect(after).toHaveLength(0);
    } finally {
      await single.close();
    }
  });

  it("rejects a malformed tenant id before touching the database", async () => {
    await expect(withTenant(app.db, "not-a-uuid", () => Promise.resolve(1))).rejects.toThrow(
      /UUID/,
    );
  });

  it("resolves a Clerk organisation to its tenant without exposing other rows", async () => {
    expect(await resolveTenantId(app.db, `org_alpha_${A}`)).toBe(A);
    expect(await resolveTenantId(app.db, "org_missing")).toBeNull();
  });
});

describe("usage ledger", () => {
  const row = (tenantId: string, projectId: string, costUsd: number) => ({
    time: new Date(),
    tenantId,
    projectId,
    jobId: null,
    runId: null,
    shotId: "SMOKE",
    step: "smoke",
    model: "test-model",
    inputTokens: 10,
    outputTokens: 5,
    images: 1,
    gpuSeconds: 0,
    costUsd,
    lane: "live" as const,
    quality: "low" as const,
    attempt: 1,
    cacheHit: false,
    requestHash: "a".repeat(64),
    note: null,
  });

  it("is append-only for the runtime role", async () => {
    const repo = createUsageLogRepository(app.db);
    await repo.insert(row(A, projectA, 0.02));
    expect(
      await pgError(withTenant(app.db, A, (tx) => tx.update(usageLog).set({ costUsd: 0 }))),
    ).toMatch(/permission denied/);
    expect(await pgError(withTenant(app.db, A, (tx) => tx.delete(usageLog)))).toMatch(
      /permission denied/,
    );
  });

  it("sums settled spend per scope and globally", async () => {
    const repo = createUsageLogRepository(app.db);
    await repo.insert(row(B, projectB, 0.5));
    expect(await repo.settledMicros({ kind: "project", tenantId: B, projectId: projectB })).toBe(
      500_000,
    );
    expect(await repo.settledMicros({ kind: "tenant", tenantId: A })).toBe(20_000);
    expect(await repo.settledMicros({ kind: "global" })).toBe(520_000);
  });

  it("cannot query ledger partitions directly", async () => {
    expect(await pgError(app.db.execute(sql`select * from usage_log_default`))).toMatch(
      /permission denied/,
    );
  });
});

describe("idempotency", () => {
  it("claims once, replays the stored response, and flags a changed request", async () => {
    const jobs = createJobRepository(app.db);
    const key = `key-${uuidv7()}`;
    const first = await jobs.claim({
      tenantId: A,
      idempotencyKey: key,
      kind: "test",
      requestHash: "h1",
    });
    expect(first.state).toBe("claimed");
    expect(
      (await jobs.claim({ tenantId: A, idempotencyKey: key, kind: "test", requestHash: "h1" }))
        .state,
    ).toBe("in_progress");
    await jobs.complete({
      tenantId: A,
      jobId: first.jobId,
      responseStatus: 202,
      responseJson: { ok: true },
    });
    expect(
      await jobs.claim({ tenantId: A, idempotencyKey: key, kind: "test", requestHash: "h1" }),
    ).toMatchObject({
      state: "completed",
      responseStatus: 202,
      responseJson: { ok: true },
    });
    expect(
      (await jobs.claim({ tenantId: A, idempotencyKey: key, kind: "test", requestHash: "h2" }))
        .state,
    ).toBe("conflict");
    // The same key in another tenant is independent.
    expect(
      (await jobs.claim({ tenantId: B, idempotencyKey: key, kind: "test", requestHash: "h9" }))
        .state,
    ).toBe("claimed");
  });
});
