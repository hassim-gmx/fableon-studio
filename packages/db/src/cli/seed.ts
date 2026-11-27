import { parseEnv } from "@storyforge/shared/env";
import { z } from "zod";
import { createDb, withConnectRetry } from "../client";
import { seed } from "../seed";
import { loadRootEnv } from "./load-env";

loadRootEnv();
// Seeding runs as the runtime role so it exercises row-level security like the app does.
const env = parseEnv("seed", z.object({ DATABASE_URL: z.url() }), process.env);
const handle = createDb(env.DATABASE_URL, { max: 1, applicationName: "storyforge-seed" });
try {
  await withConnectRetry(() => seed(handle.db));
  console.log("Seed data ready: Demo Studio, 5 members, The Boy Who Cried Wolf.");
} finally {
  await handle.close();
}
