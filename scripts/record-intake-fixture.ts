/**
 * Record the model output for the sample planner as golden fixtures (packages/bible/fixtures).
 * Every call goes through the gateway and is logged with shot ID PLAN. Re-run after prompt changes:
 *   pnpm tsx scripts/record-intake-fixture.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import { enrichPlan, extractPlan, type StructuredCall, validatePlan } from "@storyforge/bible";
import { extractPdfText } from "@storyforge/bible/pdf";
import { createDb, SEED } from "@storyforge/db";
import { buildGateway } from "@storyforge/gateway";
import { createLogger, createRedis, loadRootEnv, ObjectStore } from "@storyforge/server-kit";
import { parseEnv, workerEnvSchema } from "@storyforge/shared/env";

loadRootEnv();
const env = parseEnv("record", workerEnvSchema, process.env);
const db = createDb(env.DATABASE_URL, { max: 2 });
const redis = createRedis(env.REDIS_URL);
const store = new ObjectStore({
  endpoint: env.R2_ENDPOINT,
  bucket: env.R2_BUCKET,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});
const { gateway } = buildGateway({
  env,
  db: db.db,
  redis,
  store,
  log: createLogger("record", "warn"),
});

const call: StructuredCall = async (req) => {
  const r = await gateway.text({
    tenantId: SEED.tenantId,
    projectId: null,
    shotId: "PLAN",
    step: req.step,
    lane: "live",
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    schema: req.schema,
    schemaName: req.schemaName,
    maxOutputTokens: req.maxOutputTokens,
  });
  console.log(
    `${req.step}: ${r.usage.inputTokens} in / ${r.usage.outputTokens} out, $${r.usage.costUsd.toFixed(4)}${r.usage.cacheHit ? " (cache)" : ""}`,
  );
  return r.json;
};

const pdf = await readFile("docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf");
const text = (await extractPdfText(pdf)).pages.join("\n\n");
await writeFile("packages/bible/fixtures/sample-planner.text.txt", text);
const plan = await extractPlan(call, text);
await writeFile(
  "packages/bible/fixtures/sample-planner.plan.json",
  JSON.stringify(plan, null, 2) + "\n",
);
const report = validatePlan(plan);
console.log(
  report.counts.map((c) => `${c.label} ${c.found}/${String(c.expected)}`).join(", "),
  "| extras:",
  report.suggestedExtras.map((e) => e.id).join(","),
  "| issues:",
  JSON.stringify(report.issues),
);
const enrichment = await enrichPlan(call, plan, report.suggestedExtras);
await writeFile(
  "packages/bible/fixtures/sample-planner.enrichment.json",
  JSON.stringify(enrichment, null, 2) + "\n",
);
console.log(
  "expressions:",
  enrichment.characters.map((c) => `${c.id}=${c.expressions.length}`).join(" "),
);
await redis.quit();
await db.close();
