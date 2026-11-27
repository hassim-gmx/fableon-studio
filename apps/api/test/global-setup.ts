import { createDb, runMigrations, seed } from "@storyforge/db";
import pg from "pg";
import { APP_URL, OWNER_URL } from "./urls";

export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: OWNER_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Test Postgres is not reachable. Run "pnpm infra:up" first. (${(err as Error).message})`,
    );
  }
  await client.query(
    "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;",
  );
  await client.end();
  await runMigrations(OWNER_URL);
  const app = createDb(APP_URL, { max: 1 });
  await seed(app.db);
  await app.close();
}
