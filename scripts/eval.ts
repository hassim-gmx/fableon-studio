/**
 * pnpm eval: the quality gate (KICKOFF section 5, Phase 9).
 *
 * Offline (default, free, runs in CI): the deterministic parts of the pipeline on the sample
 * planner: counts, keyframe plan, prompt slots and reference rules, review pass rules, board
 * layout, subtitles, cost allocation. Any change that breaks them fails the build.
 *
 * Measured (`pnpm eval --project <id>`, free, reads the ledger): pass rates and cost per keyframe
 * of a real project against eval/baseline.json. Fails if a pass rate drops more than 10 points or
 * cost per approved keyframe rises more than 15%. `--update-baseline` saves the current numbers.
 * No model is called in either mode.
 */
import { readFile, writeFile } from "node:fs/promises";
import {
  buildBible,
  emotionIntensity,
  enrichment,
  framingRule,
  keyframeCount,
  keyframePrompt,
  panelEditPrompt,
  panelPrompt,
  panelRefSlugs,
  plannerDoc,
  runPlan,
  type ShotFile,
  validatePlan,
} from "@storyforge/bible";
import { boardGrid } from "@storyforge/compose";
import { costPerShot, type ShotInfo, type UsageRow } from "@storyforge/compose/report";
import { sceneSrt, subtitleText, timeline } from "@storyforge/compose/text";
import {
  deriveLessons,
  panelPasses,
  PANEL_CHECKS,
  type PanelReview,
  planFix,
  problemArea,
} from "@storyforge/review";
import { loadRootEnv } from "@storyforge/server-kit";
import pg from "pg";

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => results.push({ name, ok, detail });
const fixture = async (f: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../packages/bible/fixtures/${f}`, import.meta.url), "utf8"));

async function offline() {
  const plan = plannerDoc.parse(await fixture("sample-planner.plan.json"));
  const report = validatePlan(plan);
  const bible = buildBible(
    plan,
    enrichment.parse(await fixture("sample-planner.enrichment.json")),
    {
      acceptedExtras: report.suggestedExtras,
    },
  );
  const shots = [...bible.entries()]
    .filter(([p]) => p.startsWith("shots/"))
    .map(([, j]) => j as ShotFile);
  const scenes = [...bible.keys()].filter((p) => p.startsWith("scenes/"));
  const dialogue = shots.filter((s) => s.dialogue).length;
  const runtime = shots.reduce((n, s) => n + s.seconds, 0);
  check(
    "Plan: 3 scenes, 17 shots, 13 dialogue lines, 73 s",
    scenes.length === 3 && shots.length === 17 && dialogue === 13 && runtime === 73,
    `${scenes.length}/${shots.length}/${dialogue}/${runtime}`,
  );
  check(
    "Plan: villagers suggested as extras",
    report.suggestedExtras.some((e) => /villager/i.test(e.name)),
  );
  const plan19 = runPlan(bible, ["S01", "S02", "S03"], { endFrames: true });
  check(
    "Keyframes: 19 with end frames, 17 without",
    keyframeCount(plan19) === 19 &&
      keyframeCount(runPlan(bible, ["S01", "S02", "S03"], { endFrames: false })) === 17,
  );

  const slots = ["[STYLE]", "[LIGHT]", "[PLACE]", "[CAST]", "[ACTION]", "[CAMERA]", "[NEVER]"];
  const badPrompt = shots.find((s) => {
    const p = panelPrompt(s, bible);
    const at = slots.map((x) => p.indexOf(x));
    return at.some((i) => i < 0) || at.some((i, k) => k > 0 && i < (at[k - 1] ?? 0));
  });
  check("Prompts: every panel prompt has the slots in order", !badPrompt, badPrompt?.id ?? "");
  check(
    "Prompts: never ask the image model for text",
    shots.every((s) => panelPrompt(s, bible).includes("No text, letters")),
  );
  const approved = new Set([
    "style-frame",
    "theo",
    "mara",
    "ben",
    "wolf",
    "villagers",
    "hillside-pasture",
    "village-square",
    "forest-edge",
  ]);
  check(
    "References: style frame first, at most 6 per panel",
    shots.every((s) => {
      const r = panelRefSlugs(s, approved);
      return (
        r[0] === "style-frame" &&
        r.length <= 6 &&
        s.cast.every((c) => !approved.has(c) || r.includes(c))
      );
    }),
  );
  const s1 = shots.find((s) => s.id === "S01_SH03");
  check(
    "Keyframes: end frame continues from the start frame",
    !!s1 && keyframePrompt(s1, bible, "end").includes("after the camera move"),
  );
  check(
    "Edits: a fix names only the change and keeps earlier fixes",
    !!s1 &&
      (() => {
        const p = panelEditPrompt(s1, bible, {
          change: "fix the hand",
          keep: ["faces"],
          history: ["earlier fix"],
          masked: true,
          refCount: 1,
        });
        return (
          p.includes("[CHANGE] fix the hand") && p.includes("earlier fix") && !p.includes("[STYLE]")
        );
      })(),
  );

  const pass = { verdict: "pass" as const, issue: "", fix: null, region: null };
  const review = (over: Partial<PanelReview["checks"]> = {}, score = 90): PanelReview => ({
    shotId: "S01_SH01",
    verdict: "pass",
    score,
    checks: {
      ...(Object.fromEntries(PANEL_CHECKS.map((c) => [c, pass])) as PanelReview["checks"]),
      ...over,
    },
    note: "",
    fixDelta: null,
    suggestions: [],
  });
  const fail = {
    verdict: "fail" as const,
    issue: "x",
    fix: "y",
    region: { x: 1, y: 1, w: 5, h: 5 },
  };
  check(
    "Review: hard checks fail, expression only warns, score below 85 fails",
    !panelPasses(review({ identity: fail }), 85).pass &&
      panelPasses(review({ expression: fail }), 85).pass &&
      !panelPasses(review({}, 84), 85).pass,
  );
  check(
    "Review: a fix is limited to the problem area",
    problemArea([fail.region]) !== null && problemArea([null]) === null,
  );
  const both = planFix({ framing: fail, wardrobe_props: fail }, "all");
  check(
    "Fixes: one redraw fixes every problem; whole-picture problems are drawn again",
    both?.mode === "redraw" &&
      both.fixes.length === 1 &&
      planFix({ wardrobe_props: fail, technical: fail }, "all")?.mode === "patch",
  );
  const strengths = shots.filter((s) => s.cast.length).map((s) => emotionIntensity(s));
  check(
    "Emotion: every cast shot states a strength, never above 4 in a family film",
    shots.filter((s) => s.cast.length).every((s) => panelPrompt(s, bible).includes("[STRENGTH]")) &&
      strengths.every((i) => i.level <= 4) &&
      strengths.some((i) => i.theatrical),
  );
  check(
    "Framing: every panel prompt states a concrete framing rule",
    shots.every((s) => panelPrompt(s, bible).includes(framingRule(s.framing))),
  );
  check(
    "Lessons: review failures are filed under the character they name",
    deriveLessons(
      { wardrobe_props: { ...fail, issue: "Theo's crook is missing" } },
      { cast: [{ slug: "theo", name: "Theo" }], framing: "Wide" },
    )[0]?.subject === "theo",
  );
  check(
    "Boards: grid by panel count (6.3)",
    boardGrid(6).cols === 3 && boardGrid(4).cols === 2 && boardGrid(10).cols === 4,
  );

  const s03 = shots
    .filter((s) => s.id.startsWith("S03_"))
    .map((s) => ({ code: s.id, seconds: s.seconds, dialogue: s.dialogue, sound: s.sound }));
  const t = timeline(s03);
  check("Animatic: S03 plays 28 s at planner timing", t.at(-1)?.end === 28, String(t.at(-1)?.end));
  check(
    "Subtitles: S03.srt has a cue per shot, sound in brackets when silent",
    sceneSrt(s03).split("-->").length - 1 === s03.length &&
      s03.some((x) => !x.dialogue && subtitleText(x).startsWith("[")),
  );

  const info: ShotInfo[] = shots.map((s) => ({
    code: s.id,
    cast: s.cast,
    location: s.location,
    faces: s.faces,
    timeOfDay: s.timeOfDay,
  }));
  const rows: UsageRow[] = [
    "PLAN",
    "STYLE",
    "LIBRARY:theo",
    "LIBRARY:hillside-pasture--dusk",
    "BOARD:S02",
    "S03",
    "S01_SH03",
  ].map((tag, i) => ({
    time: new Date(),
    shotId: tag,
    step: i > 5 ? "keyframe" : "panel",
    model: "m",
    inputTokens: 0,
    outputTokens: 0,
    images: 1,
    gpuSeconds: 0,
    costMicros: 12_345 + i * 997,
    attempt: 1,
    cacheHit: false,
    lane: "live",
  }));
  const per = costPerShot(rows, info);
  check(
    "Cost: per-shot allocation totals the ledger exactly",
    per.reduce((n, c) => n + c.totalMicros, 0) === rows.reduce((n, r) => n + r.costMicros, 0),
  );
}

interface Metrics {
  panelsFirstTime: number;
  keyframesPassed: number;
  keyframesFirstTime: number;
  costPerApprovedKeyframe: number;
}

async function measured(projectId: string, update: boolean) {
  loadRootEnv();
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
  await c.connect();
  const q = async (sql: string) =>
    (await c.query(sql, [projectId])).rows[0] as Record<string, string>;
  const panels =
    await q(`select count(*) filter (where pv.version = 1)::float / nullif(count(*), 0) as r
    from shot s join panel_version pv on pv.id = s.current_panel_version_id where s.project_id = $1`);
  const kf =
    await q(`select count(*) filter (where k.status in ('approved','awaiting_approval'))::float / nullif(count(*),0) as passed,
      count(*) filter (where k.attempt = 1)::float / nullif(count(*),0) as first,
      count(*) filter (where k.status = 'approved') as approved
    from (select distinct on (k.shot_id, k.slot) k.* from keyframe k join keyframe_run r on r.id = k.run_id
          where r.project_id = $1 and k.image_key is not null order by k.shot_id, k.slot, k.created_at desc) k`);
  const spend = await q(
    `select coalesce(sum(cost_micros),0) as m from usage_log where project_id = $1`,
  );
  await c.end();
  const now: Metrics = {
    panelsFirstTime: Number(panels.r ?? 0),
    keyframesPassed: Number(kf.passed ?? 0),
    keyframesFirstTime: Number(kf.first ?? 0),
    costPerApprovedKeyframe: Number(kf.approved)
      ? Number(spend.m) / 1_000_000 / Number(kf.approved)
      : 0,
  };
  const file = new URL("../eval/baseline.json", import.meta.url);
  if (update) {
    await writeFile(
      file,
      `${JSON.stringify({ projectId, savedAt: new Date().toISOString(), ...now }, null, 2)}\n`,
    );
    console.log("Baseline saved:", now);
    return;
  }
  const base = JSON.parse(await readFile(file, "utf8").catch(() => "null")) as Metrics | null;
  if (!base) {
    check("Measured: a baseline exists", false, "run with --update-baseline first");
    return;
  }
  const pts = (k: keyof Metrics) =>
    `${(base[k] * 100).toFixed(0)}% -> ${(now[k] * 100).toFixed(0)}%`;
  check(
    "Measured: panels right first time did not drop over 10 points",
    now.panelsFirstTime >= base.panelsFirstTime - 0.1,
    pts("panelsFirstTime"),
  );
  check(
    "Measured: keyframes passing review did not drop over 10 points",
    now.keyframesPassed >= base.keyframesPassed - 0.1,
    pts("keyframesPassed"),
  );
  check(
    "Measured: keyframes right first time did not drop over 10 points",
    now.keyframesFirstTime >= base.keyframesFirstTime - 0.1,
    pts("keyframesFirstTime"),
  );
  check(
    "Measured: cost per approved keyframe rose 15% or less",
    now.costPerApprovedKeyframe <= base.costPerApprovedKeyframe * 1.15,
    `$${base.costPerApprovedKeyframe.toFixed(3)} -> $${now.costPerApprovedKeyframe.toFixed(3)}`,
  );
}

const args = process.argv.slice(2);
const project = args[args.indexOf("--project") + 1];
if (args.includes("--project") && project)
  await measured(project, args.includes("--update-baseline"));
else await offline();

for (const r of results)
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(
  failed
    ? `\n${failed} of ${results.length} checks failed.`
    : `\nAll ${results.length} checks passed.`,
);
process.exit(failed ? 1 : 0);
