import { sql } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import { TEST_APP_URL, TEST_OWNER_URL } from "./urls";

describe("database pool", () => {
  it("survives an idle connection being closed by the server (no process crash)", async () => {
    const h = createDb(TEST_APP_URL, { max: 1, applicationName: "storyforge-pool-test" });
    await h.db.execute(sql`select 1`);
    // Close the idle pooled connection from the server side, as a proxy or failover would.
    const owner = new pg.Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    await owner.query(
      `select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'storyforge-pool-test'`,
    );
    await owner.end();
    await new Promise((r) => setTimeout(r, 200));
    // The next query gets a fresh connection.
    const r = await h.db.execute(sql`select 1 as ok`);
    expect(r.rows[0]).toEqual({ ok: 1 });
    await h.close();
  });

  it("survives a connection closed in the middle of a transaction", async () => {
    const h = createDb(TEST_APP_URL, { max: 1, applicationName: "storyforge-pool-tx-test" });
    const kill = async () => {
      const owner = new pg.Client({ connectionString: TEST_OWNER_URL });
      await owner.connect();
      await owner.query(
        `select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'storyforge-pool-tx-test'`,
      );
      await owner.end();
      await new Promise((r) => setTimeout(r, 200));
    };
    await expect(
      h.db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        await kill(); // the connection dies while checked out and idle between queries
        await tx.execute(sql`select 2`);
      }),
    ).rejects.toThrow();
    const r = await h.db.execute(sql`select 1 as ok`);
    expect(r.rows[0]).toEqual({ ok: 1 });
    await h.close();
  });
});
