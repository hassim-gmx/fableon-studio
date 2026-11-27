import pg from "pg";
import { runMigrations } from "../src/migrate";
import { TEST_OWNER_URL } from "./urls";

export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_OWNER_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Test Postgres is not reachable. Run "pnpm infra:up" first. (${(err as Error).message})`,
    );
  }
  // Start every run from an empty schema so tests never depend on leftovers.
  await client.query(
    "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;",
  );
  await client.end();
  await runMigrations(TEST_OWNER_URL);
}
