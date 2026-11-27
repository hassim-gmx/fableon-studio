import { parseEnv } from "@storyforge/shared/env";
import pg from "pg";
import { z } from "zod";
import { loadRootEnv } from "./load-env";

/**
 * Give the runtime role a login on a hosted database (ADR-0002). Run once per database after
 * `pnpm db:migrate`. The password comes from STORYFORGE_APP_DB_PASSWORD so it never appears in a
 * command line, chat or log.
 *
 *   STORYFORGE_APP_DB_PASSWORD=<from vault> pnpm db:app-role
 */
loadRootEnv();
const env = parseEnv(
  "app-role",
  z.object({
    DATABASE_URL_UNPOOLED: z.url(),
    STORYFORGE_APP_DB_PASSWORD: z
      .string()
      .min(24, "use at least 24 characters (openssl rand -hex 24)"),
  }),
  process.env,
);

const client = new pg.Client({ connectionString: env.DATABASE_URL_UNPOOLED });
await client.connect();
try {
  const exists = await client.query("select 1 from pg_roles where rolname = 'storyforge_app'");
  if (exists.rowCount === 0)
    throw new Error("Role storyforge_app does not exist. Run pnpm db:migrate first.");
  // ALTER ROLE cannot take bind parameters; quote the literal safely instead.
  const literal = client.escapeLiteral(env.STORYFORGE_APP_DB_PASSWORD);
  await client.query(`ALTER ROLE storyforge_app WITH LOGIN PASSWORD ${literal}`);
  console.log("storyforge_app can now log in. Point DATABASE_URL at it.");
} finally {
  await client.end();
}
