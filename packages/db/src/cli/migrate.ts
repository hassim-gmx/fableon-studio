import { migratorEnvSchema, parseEnv } from "@storyforge/shared/env";
import { runMigrations } from "../migrate";
import { loadRootEnv } from "./load-env";

loadRootEnv();
const env = parseEnv("migrate", migratorEnvSchema, process.env);
await runMigrations(env.DATABASE_URL_UNPOOLED);
console.log("Migrations applied.");
