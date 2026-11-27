import { runMigrations } from "@storyforge/db";
import { migratorEnvSchema, parseEnv } from "@storyforge/shared/env";

// Pre-deploy step: apply database migrations with the owner connection before new code starts.
const env = parseEnv("migrate", migratorEnvSchema, process.env);
await runMigrations(env.DATABASE_URL_UNPOOLED);
process.stdout.write("Migrations applied.\n");
