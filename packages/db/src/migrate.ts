import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, withConnectRetry } from "./client";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

/**
 * Apply migrations with the owner connection (DATABASE_URL_UNPOOLED). Never run with the runtime
 * role: it cannot create tables, policies or roles, by design.
 */
export async function runMigrations(ownerConnectionString: string): Promise<void> {
  const handle = createDb(ownerConnectionString, {
    max: 1,
    applicationName: "storyforge-migrator",
    statementTimeoutMs: 120_000,
  });
  try {
    await withConnectRetry(() =>
      migrate(handle.db, { migrationsFolder: MIGRATIONS_DIR, migrationsSchema: "drizzle" }),
    );
  } finally {
    await handle.close();
  }
}
