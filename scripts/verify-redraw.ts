/**
 * pnpm verify:redraw: measures the redraw changes (fix every problem in one redraw, lessons,
 * emotion strength, framing rules) on real failed panels, against what the old redraw did.
 *
 * For each failed panel version that was redrawn before, it redraws the same version again
 * with the new code (an automatic "fix all") and reviews the result, then compares:
 *   - pass rate after one redraw (old child version vs new version),
 *   - repeated problems (checks that failed before and still fail),
 *   - new problems (checks that passed before and now fail).
 * Afterwards every shot's current panel is put back, so approved boards are not changed; the
 * new versions stay in each panel's history.
 *
 *   pnpm verify:redraw --tenant <id> --project <id> [--limit 10]          dry run, free
 *   pnpm verify:redraw --tenant <id> --project <id> [--limit 10] --spend  draws and reviews
 */
import { createDb, tables, withTenant } from "@storyforge/db";
import { buildGateway } from "@storyforge/gateway";
import { PANEL_CHECKS, type PanelCheckResult } from "@storyforge/review";
import { createLogger, createRedis, loadRootEnv, ObjectStore } from "@storyforge/server-kit";
import { parseEnv, workerEnvSchema } from "@storyforge/shared/env";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { createBoardActivities } from "../apps/worker/src/board-activities";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const projectId = arg("project");
const tenantId = arg("tenant");
const limit = Number(arg("limit") ?? 10);
const spend = process.argv.includes("--spend");
if (!projectId || !tenantId) throw new Error("Pass --tenant <id> --project <id>");

loadRootEnv();
const env = parseEnv("worker", workerEnvSchema, process.env);
const log = createLogger("verify", "warn");
const db = createDb(env.DATABASE_URL, { max: 4, applicationName: "storyforge-verify" });
const redis = createRedis(env.REDIS_URL);
const store = new ObjectStore({
  endpoint: env.R2_ENDPOINT,
  bucket: env.R2_BUCKET,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});

type Checks = Partial<Record<string, PanelCheckResult>>;
const failing = (c: Checks) =>
  // Older reviews stored bare strings; only itemised fail or warn checks count.
  PANEL_CHECKS.filter((k) => ["fail", "warn"].includes(c[k]?.verdict ?? ""));
const hardFail = (c: Checks) => PANEL_CHECKS.filter((k) => c[k]?.verdict === "fail");

async function main() {
  // Read through RLS as the tenant, like the worker.
  const project = (
    await withTenant(db.db, tenantId ?? "", (tx) =>
      tx
        .select({ tenantId: tables.project.tenantId, name: tables.project.name })
        .from(tables.project)
        .where(eq(tables.project.id, projectId ?? ""))
        .limit(1),
    )
  )[0];
  if (!project) throw new Error("No such project");
  const ref = { tenantId: project.tenantId, projectId: projectId ?? "" };

  // Failed versions that were redrawn before, with the old redraw's review.
  const child = alias(tables.panelVersion, "child");
  const childReview = alias(tables.review, "child_review");
  const rows = await withTenant(db.db, ref.tenantId, (tx) =>
    tx
      .select({
        baseId: tables.panelVersion.id,
        shotId: tables.panelVersion.shotId,
        code: tables.shot.code,
        sceneId: tables.shot.sceneId,
        current: tables.shot.currentPanelVersionId,
        baseChecks: tables.review.checksJson,
        baseFix: tables.review.fixDelta,
        oldVerdict: childReview.verdict,
        oldChecks: childReview.checksJson,
      })
      .from(tables.panelVersion)
      .innerJoin(tables.shot, eq(tables.shot.id, tables.panelVersion.shotId))
      .innerJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
      .innerJoin(child, eq(child.parentVersionId, tables.panelVersion.id))
      .innerJoin(childReview, eq(childReview.id, child.reviewId))
      .where(
        and(
          eq(tables.shot.projectId, ref.projectId),
          eq(tables.review.verdict, "fail"),
          isNotNull(tables.panelVersion.imageKey),
          // Leave out versions this script already redrew.
          sql`not exists (select 1 from panel_version x where x.parent_version_id = ${tables.panelVersion.id} and x.prompt_spec_json->>'plan' is not null)`,
        ),
      )
      .orderBy(tables.shot.code),
  );
  // One base per shot (its latest failed version), so no shot dominates.
  const seen = new Set<string>();
  // Only reviews that itemised their checks can be compared check by check.
  const picked = rows
    .filter((r) => failing(r.baseChecks as Checks).length > 0)
    .filter((r) => !seen.has(r.shotId) && seen.add(r.shotId))
    .slice(0, limit);
  console.log(`${project.name}: ${rows.length} redrawn failed versions, ${picked.length} picked.`);
  for (const r of picked)
    console.log(
      `  ${r.code}: base fails ${failing(r.baseChecks as Checks).join(", ")}; old redraw ${r.oldVerdict}`,
    );
  if (!spend) {
    console.log("Dry run. Add --spend to draw and review (about $0.10 a panel).");
    return;
  }

  const { gateway } = buildGateway({ env, db: db.db, redis, store, log });
  const acts = createBoardActivities({
    db: db.db,
    redis,
    store,
    gateway,
    passScore: env.REVIEW_PASS_SCORE,
  });
  const out: {
    code: string;
    oldPass: boolean;
    newPass: boolean;
    oldRepeat: number;
    newRepeat: number;
    oldNew: number;
    newNew: number;
    mode: string;
  }[] = [];
  for (const r of picked) {
    const base = r.baseChecks as Checks;
    const old = r.oldChecks as Checks;
    try {
      const id = await acts.panelGenerate({
        ...ref,
        sceneId: r.sceneId,
        shotId: r.shotId,
        attempt: 2,
        fixDelta: r.baseFix,
        baseVersionId: r.baseId,
        area: null,
        pilotSceneCode: null,
        fixChecks: "all",
      });
      const [res] = await acts.boardReview({
        ...ref,
        sceneId: r.sceneId,
        shotIds: [r.shotId],
        attempt: 2,
      });
      const v = (
        await withTenant(db.db, ref.tenantId, (tx) =>
          tx
            .select({ checks: tables.review.checksJson, spec: tables.panelVersion.promptSpecJson })
            .from(tables.panelVersion)
            .innerJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
            .where(eq(tables.panelVersion.id, id))
            .limit(1),
        )
      )[0];
      const now = (v?.checks ?? {}) as Checks;
      const was = new Set(failing(base));
      const row = {
        code: r.code,
        oldPass: r.oldVerdict !== "fail",
        newPass: res?.pass ?? false,
        oldRepeat: hardFail(old).filter((k) => was.has(k)).length,
        newRepeat: hardFail(now).filter((k) => was.has(k)).length,
        oldNew: hardFail(old).filter((k) => !was.has(k)).length,
        newNew: hardFail(now).filter((k) => !was.has(k)).length,
        mode: (v?.spec as { plan?: string } | null)?.plan ?? "?",
      };
      out.push(row);
      console.log(JSON.stringify(row));
    } finally {
      // Put the shot's current panel back: approved boards stay exactly as they were.
      await withTenant(db.db, ref.tenantId, (tx) =>
        tx
          .update(tables.shot)
          .set({ currentPanelVersionId: r.current })
          .where(eq(tables.shot.id, r.shotId)),
      );
    }
  }
  const n = out.length || 1;
  const sum = (f: (x: (typeof out)[number]) => number) => out.reduce((a, x) => a + f(x), 0);
  console.log("\nResult over", out.length, "panels");
  console.log(
    `  pass after one redraw: old ${sum((x) => +x.oldPass)}/${out.length} (${Math.round((100 * sum((x) => +x.oldPass)) / n)}%), new ${sum((x) => +x.newPass)}/${out.length} (${Math.round((100 * sum((x) => +x.newPass)) / n)}%)`,
  );
  console.log(
    `  repeated problems: old ${sum((x) => x.oldRepeat)}, new ${sum((x) => x.newRepeat)}`,
  );
  console.log(
    `  new problems introduced: old ${sum((x) => x.oldNew)}, new ${sum((x) => x.newNew)}`,
  );
  console.log(
    `  fix route: ${["redraw", "patch", "edit"].map((m) => `${m} ${out.filter((x) => x.mode === m).length}`).join(", ")}`,
  );
  const lessons = await withTenant(db.db, ref.tenantId, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tables.lesson)
      .where(eq(tables.lesson.projectId, ref.projectId)),
  );
  console.log(`  lessons stored for the project: ${lessons[0]?.n ?? 0}`);
}

main()
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.close();
    redis.disconnect();
  });
