import { APP_NAME } from "@storyforge/shared";
import {
  emotionIntensity,
  keyframePrompt,
  LEVEL_WORD,
  maxLevelFor,
  panelEditPrompt,
  panelRefSlugs,
  runPlan,
  type ShotFile,
} from "@storyforge/bible";
import { imageSize, patchApply, patchInput } from "@storyforge/compose";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import type { Gateway } from "@storyforge/gateway";
import {
  boardReview,
  locateChange,
  PANEL_CHECK_LABELS,
  type PanelCheckResult,
  deriveLessons,
  lessonSubjects,
  panelPasses,
  personLesson,
  planFix,
  problemArea,
} from "@storyforge/review";
import {
  contentKey,
  type ObjectStore,
  publishProjectEvent,
  type Redis,
  sha256,
} from "@storyforge/server-kit";
import type { KeyframeActivities, KeyframeResult, RunRef, RunScene } from "@storyforge/workflows";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { createLessons } from "./lessons";

export interface RunDeps {
  db: Database;
  redis: Redis;
  store: ObjectStore;
  gateway: Gateway;
  passScore: number;
  webAppUrl: string;
}

/** What a run was started with (keyframe_run.config_json), validated by the API. */
export interface RunConfig {
  sceneCodes: string[];
  endFrames: boolean;
  quality: "low" | "medium" | "high";
  retries: number;
  budgetCapUsd: number | null;
}

/** Frozen inputs: later edits to the Bible, boards or library never change a running batch. */
interface Snapshot {
  bible: Record<string, unknown>;
  panels: Record<string, { versionId: string; imageKey: string }>;
  refs: Record<string, string>;
  bibleVersions: Record<string, number>;
}

const SIZE = "1536x864";

const REVIEW_SYSTEM = `You are a strict continuity supervisor reviewing the keyframes of an animated film.
Each keyframe under "Judge" comes with its approved storyboard panel: the keyframe must keep the panel's composition,
camera, cast, poses and expressions, at finished quality. Grade each check pass, warn or fail against the shot spec, the
panel and the references: needed, characters (exactly the cast), identity (faces and hair match the references),
wardrobe_props, expression (matches the emotion at the stated emotionStrength; stronger than stated, such as a grimace
or bared teeth when the strength is subtle or clear, is warn, far stronger is fail; say "stronger than asked" or
"weaker than asked"), framing (matches the panel and spec), location_time, continuity (consistent with the other
keyframes of the scene: props, hands, screen direction, light; this is the continuity pass), technical (anatomy, no
artefacts, 16:9), story_rules, clean_frame (no text, letters, signatures or watermarks).
Some judged keyframes are edits of an earlier version; the earlier version is attached and labelled with the change
that was asked for. A check that passed on the earlier version stays pass unless the edit visibly broke it; do not raise
new problems in parts of the image that did not change.
For each check give: verdict; issue: what exactly is wrong, naming the person, object or part of the frame, or "" when
it passes; fix: the smallest instruction that fixes it, or null; region: where the problem is, in percent of the image
from the top-left ({x, y, w, h}), or null when it passes or is the whole frame.
score 0 to 100. note: one or two plain sentences for the creator. fixDelta: one instruction that fixes every failed check,
or null. suggestions: up to three short redraw instructions, the first fixing everything; [] when it passes cleanly.
shotId: the label given for the keyframe (for example "S01_SH03" or "S01_SH03_end"). Images marked Context are other
keyframes of the scene, for continuity only; do not return results for them.`;

const LOCATE_SYSTEM = `You find where a requested change belongs in a keyframe of an animated film.
region: a box around everything the change must repaint, in percent of the image from the top-left ({x, y, w, h}),
including the whole object being changed and a little around it. wholeFrame: true only when the change affects most of
the image (composition, camera, lighting, adding or moving a character); then region is null.`;

const label = (code: string, slot: "start" | "end") => (slot === "end" ? `${code}_end` : code);

/**
 * Usage tags for run calls (brief usage log): a keyframe is logged against its shot ID, end
 * frames too (the step says "keyframe end"); a scene review against the scene ID.
 */
export const runUsageTag = {
  keyframe: (shotCode: string): string => shotCode,
  review: (shotCode: string): string => shotCode.slice(0, 3),
};

export function createRunActivities(deps: RunDeps): KeyframeActivities {
  const { db, redis, store, gateway } = deps;
  const memory = createLessons(db);
  // Snapshots never change after runPrepare, so caching them per process is safe.
  const snapshots = new Map<string, Snapshot>();

  async function runRow(ref: RunRef) {
    const row = (
      await withTenant(db, ref.tenantId, (tx) =>
        tx.select().from(tables.keyframeRun).where(eq(tables.keyframeRun.id, ref.runId)).limit(1),
      )
    )[0];
    if (!row) throw new Error("Run not found");
    return row;
  }

  async function snapshot(ref: RunRef): Promise<Snapshot> {
    const hit = snapshots.get(ref.runId);
    if (hit) return hit;
    const row = await runRow(ref);
    if (!row.inputsSnapshot) throw new Error("Run inputs are not frozen yet");
    const s = row.inputsSnapshot as Snapshot;
    if (snapshots.size > 50) snapshots.clear();
    snapshots.set(ref.runId, s);
    return s;
  }

  async function budget(ref: RunRef) {
    const row = await runRow(ref);
    const project = (
      await withTenant(db, ref.tenantId, (tx) =>
        tx
          .select({ cap: tables.project.budgetCapUsd })
          .from(tables.project)
          .where(eq(tables.project.id, ref.projectId))
          .limit(1),
      )
    )[0];
    return {
      config: row.configJson as RunConfig,
      budget: { projectCapUsd: project?.cap ?? null, runCapUsd: row.budgetCapUsd },
    };
  }

  async function keyframeRows(ref: RunRef, ids: string[]) {
    if (ids.length === 0) return [];
    return withTenant(db, ref.tenantId, (tx) =>
      tx
        .select({ k: tables.keyframe, code: tables.shot.code, sceneId: tables.shot.sceneId })
        .from(tables.keyframe)
        .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
        .where(and(eq(tables.keyframe.runId, ref.runId), inArray(tables.keyframe.id, ids))),
    );
  }

  async function changed(ref: RunRef) {
    await publishProjectEvent(redis, {
      type: "project.updated",
      projectId: ref.projectId,
      at: new Date().toISOString(),
    });
  }

  return {
    async runPrepare(ref) {
      const row = await runRow(ref);
      const config = row.configJson as RunConfig;
      return withTenant(db, ref.tenantId, async (tx) => {
        let snap = row.inputsSnapshot as Snapshot | null;
        if (!snap) {
          const bible = await readBible(tx, ref.projectId);
          const shots = await tx
            .select({
              id: tables.shot.id,
              code: tables.shot.code,
              panel: tables.panelVersion.id,
              key: tables.panelVersion.imageKey,
            })
            .from(tables.shot)
            .leftJoin(
              tables.panelVersion,
              eq(tables.panelVersion.id, tables.shot.currentPanelVersionId),
            )
            .where(eq(tables.shot.projectId, ref.projectId));
          const refs = await tx
            .select({ slug: tables.asset.slug, key: tables.assetVersion.imageKey })
            .from(tables.asset)
            .innerJoin(
              tables.assetVersion,
              eq(tables.assetVersion.id, tables.asset.lockedVersionId),
            )
            .where(eq(tables.asset.projectId, ref.projectId));
          snap = {
            bible: Object.fromEntries([...bible].map(([p, f]) => [p, f.json])),
            bibleVersions: Object.fromEntries([...bible].map(([p, f]) => [p, f.version])),
            panels: Object.fromEntries(
              shots.flatMap((s) =>
                s.panel && s.key ? [[s.id, { versionId: s.panel, imageKey: s.key }]] : [],
              ),
            ),
            refs: Object.fromEntries(refs.flatMap((r) => (r.key ? [[r.slug, r.key]] : []))),
          };
          await tx
            .update(tables.keyframeRun)
            .set({ inputsSnapshot: snap, startedAt: new Date() })
            .where(eq(tables.keyframeRun.id, ref.runId));
        }
        const bible = new Map(Object.entries(snap.bible));
        const plan = runPlan(bible, config.sceneCodes, { endFrames: config.endFrames });
        const scenes = await tx
          .select({ id: tables.scene.id, code: tables.scene.code })
          .from(tables.scene)
          .where(eq(tables.scene.projectId, ref.projectId));
        const shots = await tx
          .select({ id: tables.shot.id, code: tables.shot.code })
          .from(tables.shot)
          .where(eq(tables.shot.projectId, ref.projectId));
        // A resumed run keeps what it already made: the latest attempt per shot and slot.
        const made = await tx
          .select({
            k: tables.keyframe,
            verdict: tables.review.verdict,
            fix: tables.review.fixDelta,
          })
          .from(tables.keyframe)
          .leftJoin(tables.review, eq(tables.review.id, tables.keyframe.reviewId))
          .where(eq(tables.keyframe.runId, ref.runId))
          .orderBy(desc(tables.keyframe.attempt));
        const latest = new Map<string, (typeof made)[number]>();
        for (const m of made) {
          const k = `${m.k.shotId}:${m.k.slot}`;
          if (!latest.has(k)) latest.set(k, m);
        }
        const existing = (shotId: string, slot: "start" | "end") => {
          const m = latest.get(`${shotId}:${slot}`);
          if (!m?.k.imageKey) return null;
          return {
            keyframeId: m.k.id,
            attempt: m.k.attempt,
            reviewed: m.k.reviewId !== null,
            pass: m.k.status === "awaiting_approval" || m.k.status === "approved",
            fixDelta: m.fix ?? null,
          };
        };
        return plan.flatMap((p): RunScene[] => {
          const scene = scenes.find((x) => x.code === p.code);
          if (!scene) return [];
          return [
            {
              sceneId: scene.id,
              code: p.code,
              items: p.shots.flatMap((s) => {
                const shot = shots.find((x) => x.code === s.code);
                return shot
                  ? s.slots.map((slot) => ({
                      shotId: shot.id,
                      code: s.code,
                      slot,
                      existing: existing(shot.id, slot),
                    }))
                  : [];
              }),
            },
          ].map((sc) => ({
            ...sc,
            approved:
              sc.items.length > 0 &&
              sc.items.every((i) => latest.get(`${i.shotId}:${i.slot}`)?.k.status === "approved"),
          }));
        });
      });
    },

    async keyframeGenerate(input) {
      const snap = await snapshot(input);
      const { config, budget: caps } = await budget(input);
      const bible = new Map(Object.entries(snap.bible));
      const shot = bible.get(`shots/${input.item.code}`) as ShotFile | undefined;
      if (!shot) throw new Error(`No Bible file for ${input.item.code}`);
      const charRefs = panelRefSlugs(shot, new Set(Object.keys(snap.refs))).flatMap((slug) => {
        const key = snap.refs[slug];
        return key ? [{ key, role: slug }] : [];
      });
      const common = {
        tenantId: input.tenantId,
        projectId: input.projectId,
        runId: input.runId,
        shotId: runUsageTag.keyframe(input.item.code),
        lane: "live" as const,
        attempt: input.attempt,
        budget: caps,
        quality: config.quality,
        // Every version row gets its own cache key, so a redraw never returns the same image.
        variant: input.rowAttempt ?? input.attempt,
      };
      const lessons = await memory.forSubjects(
        input,
        lessonSubjects({ code: shot.id, cast: shot.cast, framing: shot.framing }),
      );

      let result: {
        imageKey: string;
        width: number;
        height: number;
        cost: number;
        hash: string;
        prompt: string;
        refs: string[];
      };
      // A person's redraw is saved as the next version; the gateway still sees attempt 1.
      const rowAttempt = input.rowAttempt ?? input.attempt;
      const base = input.baseKeyframeId
        ? (await keyframeRows(input, [input.baseKeyframeId]))[0]?.k
        : undefined;
      const review = base?.reviewId
        ? (
            await withTenant(db, input.tenantId, (tx) =>
              tx
                .select({ checks: tables.review.checksJson })
                .from(tables.review)
                .where(eq(tables.review.id, base.reviewId ?? ""))
                .limit(1),
            )
          )[0]
        : undefined;
      const checks = Object.entries((review?.checks ?? {}) as Record<string, PanelCheckResult>);
      // One redraw fixes every selected problem (automatic fixes select them all).
      const plan = base
        ? planFix(Object.fromEntries(checks), input.fixChecks ?? (input.human ? null : "all"))
        : null;
      // A review that flagged checks without wording falls back to its own fix instruction.
      if (plan?.fixes.length === 0 && input.fixDelta) plan.fixes.push(input.fixDelta);
      const change = plan
        ? plan.fixes.length > 1
          ? plan.fixes.map((f, i) => `(${i + 1}) ${f}`).join(" ")
          : (plan.fixes[0] ?? input.fixDelta)
        : input.fixDelta;
      if (base && !plan && input.human && input.fixDelta) {
        const l = personLesson(shot.id, input.fixDelta);
        if (l) await memory.record(input, [l], "person", shot.id);
      }
      if (base?.imageKey && change && plan?.mode !== "redraw") {
        // A fix edits the keyframe; with a known problem area only that area changes.
        const keep = checks
          .filter(([, c]) => c.verdict === "pass")
          .map(([k]) => (PANEL_CHECK_LABELS as Partial<Record<string, string>>)[k] ?? k);
        let area = input.area ?? (plan?.mode === "patch" ? plan.area : null);
        // A person's change without an area: a cheap call finds where it belongs.
        if (!area && input.human && !plan) {
          const found = await gateway.vision({
            tenantId: input.tenantId,
            projectId: input.projectId,
            runId: input.runId,
            shotId: runUsageTag.keyframe(input.item.code),
            step: "keyframe locate",
            lane: "live",
            attempt: input.attempt,
            budget: caps,
            messages: [
              { role: "system", content: LOCATE_SYSTEM },
              { role: "user", content: `Change: ${input.fixDelta}` },
            ],
            images: [{ key: base.imageKey, detail: "low" }],
            schema: locateChange,
            schemaName: "locate_change",
            maxOutputTokens: 300,
          });
          if (!found.json.wholeFrame && found.json.region)
            area = problemArea([found.json.region], 2);
        }
        // Memory: every change made along this keyframe's versions, so a redraw never undoes one.
        const history: string[] = [];
        let parent: string | null = base.id;
        for (let depth = 0; parent && depth < 8; depth++) {
          const row: { spec: unknown; parent: string | null } | undefined = (
            await withTenant(db, input.tenantId, (tx) =>
              tx
                .select({
                  spec: tables.keyframe.promptSpecJson,
                  parent: tables.keyframe.parentKeyframeId,
                })
                .from(tables.keyframe)
                .where(eq(tables.keyframe.id, parent ?? ""))
                .limit(1),
            )
          )[0];
          const fd = (row?.spec as { fixDelta?: string | null } | null)?.fixDelta;
          if (fd) history.unshift(fd);
          parent = row?.parent ?? null;
        }
        const original = await store.get(base.imageKey);
        if (!original) throw new Error("The keyframe to fix is missing from storage");
        if (area) {
          const patch = await patchInput(original, area);
          const cropKey = contentKey(input.tenantId, "patches", sha256(patch.crop), "png");
          const maskKey = contentKey(input.tenantId, "masks", sha256(patch.mask), "png");
          await store.put(cropKey, patch.crop, "image/png");
          await store.put(maskKey, patch.mask, "image/png");
          const refs = [{ key: cropKey, role: "crop" }, ...charRefs.slice(1, 3)];
          const prompt = panelEditPrompt(shot, bible, {
            change,
            keep,
            history,
            masked: true,
            refCount: refs.length - 1,
            crop: true,
            failures: plan?.failures ?? [],
            lessons,
          });
          const res = await gateway.image({
            ...common,
            step: "keyframe patch",
            promptSpec: { prompt },
            refs,
            mask: { key: maskKey },
            size: patch.size,
          });
          const edited = await store.get(res.imageKey);
          if (!edited) throw new Error("The edited patch was not saved");
          const png = await patchApply(original, edited, patch.box, area);
          const imageKey = contentKey(input.tenantId, "keyframes", sha256(png), "png");
          await store.put(imageKey, png, "image/png");
          const dims = await imageSize(png);
          result = {
            imageKey,
            ...dims,
            cost: res.usage.costUsd,
            hash: res.usage.requestHash,
            prompt,
            refs: refs.map((r) => r.role),
          };
        } else {
          const refs = [
            { key: base.imageKey, role: "base" },
            ...charRefs.filter((r) => r.role !== "style-frame").slice(0, 3),
          ];
          const prompt = panelEditPrompt(shot, bible, {
            change,
            keep,
            history,
            masked: false,
            refCount: refs.length - 1,
            failures: plan?.failures ?? [],
            lessons,
          });
          const res = await gateway.image({
            ...common,
            step: "keyframe fix",
            promptSpec: { prompt },
            refs,
            size: SIZE,
          });
          result = {
            imageKey: res.imageKey,
            width: res.width ?? 1536,
            height: res.height ?? 864,
            cost: res.usage.costUsd,
            hash: res.usage.requestHash,
            prompt,
            refs: refs.map((r) => r.role),
          };
        }
      } else {
        // First draw: the approved panel (or, for an end frame, the start keyframe) is Image 1.
        let source = snap.panels[input.item.shotId]?.imageKey;
        if (input.item.slot === "end" && input.startKeyframeId) {
          const start = (await keyframeRows(input, [input.startKeyframeId]))[0]?.k;
          if (start?.imageKey) source = start.imageKey;
        }
        if (!source) throw new Error(`${input.item.code} has no approved panel`);
        const refs = [
          { key: source, role: input.item.slot === "end" ? "start" : "panel" },
          ...charRefs,
        ];
        // A whole-picture problem is drawn again from the approved panel with every fix at once.
        const prompt = keyframePrompt(
          shot,
          bible,
          input.item.slot,
          plan ? { fixes: plan.fixes, failures: plan.failures, lessons } : { lessons },
        );
        const res = await gateway.image({
          ...common,
          step: plan ? "keyframe redraw" : input.item.slot === "end" ? "keyframe end" : "keyframe",
          promptSpec: { prompt },
          refs,
          size: SIZE,
        });
        result = {
          imageKey: res.imageKey,
          width: res.width ?? 1536,
          height: res.height ?? 864,
          cost: res.usage.costUsd,
          hash: res.usage.requestHash,
          prompt,
          refs: refs.map((r) => r.role),
        };
      }

      return withTenant(db, input.tenantId, async (tx) => {
        // Idempotent per (run, shot, slot, attempt): a retried activity returns the same row,
        // and a row left without an image (its draw failed earlier) is filled in.
        const values = {
          tenantId: input.tenantId,
          runId: input.runId,
          shotId: input.item.shotId,
          slot: input.item.slot,
          parentKeyframeId: input.baseKeyframeId,
          imageKey: result.imageKey,
          width: result.width,
          height: result.height,
          quality: config.quality,
          promptHash: result.hash,
          promptSpecJson: {
            prompt: result.prompt,
            fixDelta: change,
            plan: plan?.mode ?? null,
            fixChecks: plan?.checks ?? null,
          },
          inputRefs: {
            refs: result.refs,
            panelVersionId: snap.panels[input.item.shotId]?.versionId,
          },
          attempt: rowAttempt,
          status: "in_review" as const,
          costUsd: result.cost,
        };
        const inserted = await tx
          .insert(tables.keyframe)
          .values(values)
          .onConflictDoUpdate({
            target: [
              tables.keyframe.runId,
              tables.keyframe.shotId,
              tables.keyframe.slot,
              tables.keyframe.attempt,
            ],
            set: values,
            setWhere: sql`${tables.keyframe.imageKey} is null`,
          })
          .returning({ id: tables.keyframe.id });
        if (inserted[0]) return inserted[0].id;
        const existing = await tx
          .select({ id: tables.keyframe.id })
          .from(tables.keyframe)
          .where(
            and(
              eq(tables.keyframe.runId, input.runId),
              eq(tables.keyframe.shotId, input.item.shotId),
              eq(tables.keyframe.slot, input.item.slot),
              eq(tables.keyframe.attempt, rowAttempt),
            ),
          )
          .limit(1);
        return existing[0]?.id ?? "";
      });
    },

    async keyframeReview(input): Promise<KeyframeResult[]> {
      const snap = await snapshot(input);
      const { budget: caps } = await budget(input);
      const bible = new Map(Object.entries(snap.bible));
      const judged = await keyframeRows(input, input.keyframeIds);
      // Context: the latest keyframe of every other item in the scene, for the continuity pass.
      const sceneRows = await withTenant(db, input.tenantId, (tx) =>
        tx
          .select({ k: tables.keyframe, code: tables.shot.code, ordinal: tables.shot.ordinal })
          .from(tables.keyframe)
          .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
          .where(
            and(eq(tables.keyframe.runId, input.runId), eq(tables.shot.sceneId, input.sceneId)),
          )
          .orderBy(asc(tables.shot.ordinal), desc(tables.keyframe.attempt)),
      );
      const judgedIds = new Set(input.keyframeIds);
      const latestContext = new Map<string, (typeof sceneRows)[number]>();
      for (const r of sceneRows) {
        const k = `${r.k.shotId}:${r.k.slot}`;
        if (!judgedIds.has(r.k.id) && !latestContext.has(k) && r.k.imageKey)
          latestContext.set(k, r);
      }
      const images: { key: string; detail: "low" | "high" }[] = [];
      const labels: string[] = [];
      const cast = new Set<string>();
      for (const { k, code } of judged) {
        const spec = bible.get(`shots/${code}`) as ShotFile | undefined;
        if (!k.imageKey || !spec) continue;
        spec.cast.forEach((c) => cast.add(c));
        images.push({ key: k.imageKey, detail: "high" });
        const strength = emotionIntensity(spec, { maxLevel: maxLevelFor(bible) });
        const watch = await memory.forSubjects(
          input,
          lessonSubjects({ code: spec.id, cast: spec.cast, framing: spec.framing }),
          4,
        );
        labels.push(
          `Image ${images.length}: Judge ${label(code, k.slot)} ${JSON.stringify({ framing: spec.framing, camera: spec.camera, cast: spec.cast, location: spec.location, timeOfDay: spec.timeOfDay, action: spec.action, emotion: spec.emotion, emotionStrength: `${strength.level} of 5 (${LEVEL_WORD[strength.level]}${strength.theatrical ? ", pretending" : ""})`, faces: spec.faces, slot: k.slot })}${watch.length ? ` Known problems to check closely: ${watch.join("; ")}.` : ""}`,
        );
        const panel = snap.panels[k.shotId]?.imageKey;
        if (panel && k.slot === "start") {
          images.push({ key: panel, detail: "low" });
          labels.push(`Image ${images.length}: approved storyboard panel for ${code}`);
        }
        const change = (k.promptSpecJson as { fixDelta?: string | null } | null)?.fixDelta;
        if (k.parentKeyframeId && change) {
          const prev = (await keyframeRows(input, [k.parentKeyframeId]))[0]?.k;
          if (prev?.imageKey) {
            images.push({ key: prev.imageKey, detail: "low" });
            labels.push(
              `Image ${images.length}: earlier version of ${label(code, k.slot)}, before the edit. Change asked for: "${change}".`,
            );
          }
        }
      }
      for (const { k, code } of latestContext.values()) {
        if (!k.imageKey) continue;
        images.push({ key: k.imageKey, detail: "low" });
        labels.push(`Image ${images.length}: Context ${label(code, k.slot)}`);
      }
      for (const slug of ["style-frame", ...cast]) {
        const key = snap.refs[slug];
        if (!key) continue;
        images.push({ key, detail: "low" });
        labels.push(
          `Image ${images.length}: reference ${slug === "style-frame" ? "style frame" : `for ${slug}`}`,
        );
      }
      const rules =
        (bible.get("film") as { storyRules?: { rule: string }[] } | undefined)?.storyRules?.map(
          (r) => r.rule,
        ) ?? [];
      const sceneCode = judged[0]?.code.slice(0, 3) ?? "S00";
      const r = await gateway.vision({
        tenantId: input.tenantId,
        projectId: input.projectId,
        runId: input.runId,
        shotId: runUsageTag.review(sceneCode),
        step: "keyframe review",
        lane: "live",
        attempt: input.attempt,
        budget: caps,
        messages: [
          { role: "system", content: REVIEW_SYSTEM },
          { role: "user", content: `Story rules: ${rules.join(" | ")}\n${labels.join("\n")}` },
        ],
        images,
        schema: boardReview,
        schemaName: "keyframe_review",
        maxOutputTokens: 9000,
      });
      const out: KeyframeResult[] = [];
      await withTenant(db, input.tenantId, async (tx) => {
        for (const { k, code } of judged) {
          const p = r.json.panels.find((x) => x.shotId === label(code, k.slot));
          if (!p) {
            await tx
              .update(tables.keyframe)
              .set({ status: "needs_human" })
              .where(eq(tables.keyframe.id, k.id));
            out.push({
              shotId: k.shotId,
              slot: k.slot,
              keyframeId: k.id,
              pass: false,
              fixDelta: null,
            });
            continue;
          }
          const d = panelPasses(p, deps.passScore);
          const rev = await tx
            .insert(tables.review)
            .values({
              tenantId: input.tenantId,
              projectId: input.projectId,
              targetType: "keyframe",
              targetId: k.id,
              verdict: d.pass ? (d.warnings.length ? "warn" : "pass") : "fail",
              score: p.score,
              checksJson: p.checks,
              // HACKATHON-SHORTCUT: the Modal identity scorer is not configured, so keyframes pass
              // on the vision review alone (ADR-0003). Production: require the identity score.
              scoresJson: {
                reasons: d.reasons,
                warnings: d.warnings,
                suggestions: p.suggestions,
                scorer: "off",
              },
              note: p.note,
              fixDelta: p.fixDelta,
              model: r.usage.model,
            })
            .returning({ id: tables.review.id });
          await tx
            .update(tables.keyframe)
            .set({
              reviewId: rev[0]?.id ?? null,
              status: d.pass ? "awaiting_approval" : "needs_human",
            })
            .where(eq(tables.keyframe.id, k.id));
          out.push({
            shotId: k.shotId,
            slot: k.slot,
            keyframeId: k.id,
            pass: d.pass,
            fixDelta: p.fixDelta ?? d.reasons.join("; "),
          });
        }
      });
      // Remember what went wrong for later keyframes and panels of the same subjects.
      for (const { k, code } of judged) {
        const p = r.json.panels.find((x) => x.shotId === label(code, k.slot));
        const spec = bible.get(`shots/${code}`) as ShotFile | undefined;
        if (!p || !spec) continue;
        const castNames = spec.cast.map((slug) => ({
          slug,
          name: (bible.get(`characters/${slug}`) as { name?: string } | undefined)?.name ?? slug,
        }));
        await memory.record(
          input,
          deriveLessons(p.checks, { cast: castNames, framing: spec.framing }),
          "review",
          code,
        );
      }
      await changed(input);
      return out;
    },

    async keyframeMark(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .update(tables.keyframe)
          .set({ status: input.status })
          .where(
            and(eq(tables.keyframe.id, input.keyframeId), eq(tables.keyframe.runId, input.runId)),
          ),
      );
      await changed(input);
    },

    async keyframeNeedsHuman(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .insert(tables.keyframe)
          .values({
            tenantId: input.tenantId,
            runId: input.runId,
            shotId: input.item.shotId,
            slot: input.item.slot,
            attempt: input.attempt,
            status: "needs_human",
            promptSpecJson: { error: input.note },
          })
          .onConflictDoUpdate({
            target: [
              tables.keyframe.runId,
              tables.keyframe.shotId,
              tables.keyframe.slot,
              tables.keyframe.attempt,
            ],
            set: { status: "needs_human" },
          }),
      );
      await changed(input);
    },

    async runStatus(input) {
      await withTenant(db, input.tenantId, async (tx) => {
        const spent = await tx.execute<{ total: string | null }>(
          sql`select coalesce(sum(cost_usd), 0) as total from usage_log where run_id = ${input.runId}`,
        );
        const done = ["completed", "failed", "cancelled"].includes(input.status);
        // Milestones for "Recent activity" (the monitor's own lines are run.event).
        if (done) {
          const p = (
            await tx
              .select({ name: tables.project.name })
              .from(tables.project)
              .where(eq(tables.project.id, input.projectId))
              .limit(1)
          )[0];
          await tx.insert(tables.auditEvent).values({
            tenantId: input.tenantId,
            action: input.status === "completed" ? "run.finished" : "run.stopped",
            entityType: "keyframe_run",
            entityId: input.runId,
            detail: { projectId: input.projectId, projectName: p?.name ?? null, note: input.note },
          });
        }
        await tx
          .update(tables.keyframeRun)
          .set({
            status: input.status,
            statusNote: input.note,
            gateSceneId: input.gateSceneId,
            costActualUsd: Number(spent.rows[0]?.total ?? 0),
            ...(done ? { finishedAt: new Date() } : {}),
          })
          .where(eq(tables.keyframeRun.id, input.runId));
      });
      await changed(input);
    },

    async runEvent(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx.insert(tables.auditEvent).values({
          tenantId: input.tenantId,
          action: "run.event",
          entityType: "keyframe_run",
          entityId: input.runId,
          detail: { text: input.text, sceneId: input.sceneId ?? null },
        }),
      );
      await changed(input);
    },

    async sceneApproveKeyframes(input) {
      const n = await withTenant(db, input.tenantId, async (tx) => {
        const rows = await tx
          .select({ id: tables.keyframe.id })
          .from(tables.keyframe)
          .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
          .where(
            and(
              eq(tables.keyframe.runId, input.runId),
              eq(tables.shot.sceneId, input.sceneId),
              eq(tables.keyframe.status, "awaiting_approval"),
            ),
          );
        if (rows.length === 0) return 0;
        await tx
          .update(tables.keyframe)
          .set({ status: "approved" })
          .where(
            inArray(
              tables.keyframe.id,
              rows.map((r) => r.id),
            ),
          );
        if (input.memberId)
          await tx.insert(tables.approval).values({
            tenantId: input.tenantId,
            projectId: input.projectId,
            entityType: "keyframe_scene",
            entityId: input.sceneId,
            versionId: input.runId,
            decision: "approved",
            comment: `Approved ${rows.length} passed keyframes at the run gate`,
            actorMemberId: input.memberId,
          });
        return rows.length;
      });
      await changed(input);
      return n;
    },

    async runNotify(input) {
      return withTenant(db, input.tenantId, async (tx) => {
        const project = (
          await tx
            .select({ name: tables.project.name })
            .from(tables.project)
            .where(eq(tables.project.id, input.projectId))
            .limit(1)
        )[0];
        const team = await tx
          .select({ memberId: tables.projectMember.memberId })
          .from(tables.projectMember)
          .where(
            and(
              eq(tables.projectMember.projectId, input.projectId),
              inArray(tables.projectMember.role, ["owner", "editor", "reviewer"]),
            ),
          );
        if (team.length === 0) return [];
        const titles: Record<typeof input.notice, string> = {
          paused: "The keyframe run is waiting for you",
          completed: "The keyframe run finished",
          failed: "The keyframe run stopped",
          cancelled: "The keyframe run was cancelled",
        };
        const link = `/projects/${input.projectId}/run`;
        const event = `run_${input.notice}`;
        const prefs = await tx
          .select()
          .from(tables.notificationPreference)
          .where(
            and(
              inArray(
                tables.notificationPreference.memberId,
                team.map((t) => t.memberId),
              ),
              eq(tables.notificationPreference.event, event),
            ),
          );
        const rows = await tx
          .insert(tables.notification)
          .values(
            team.map((t) => {
              const p = prefs.find((x) => x.memberId === t.memberId);
              const email = p?.email ?? input.notice !== "cancelled";
              return {
                tenantId: input.tenantId,
                memberId: t.memberId,
                event,
                payload: {
                  event,
                  projectId: input.projectId,
                  projectName: project?.name ?? "",
                  actorName: APP_NAME,
                  title: titles[input.notice],
                  body: input.text,
                  link,
                  url: `${deps.webAppUrl.replace(/\/$/, "")}${link}`,
                },
                channels: [...((p?.inApp ?? true) ? ["in_app"] : []), ...(email ? ["email"] : [])],
              };
            }),
          )
          .returning({ id: tables.notification.id, memberId: tables.notification.memberId });
        for (const r of rows)
          await publishProjectEvent(redis, {
            type: "notification.created",
            projectId: input.projectId,
            at: new Date().toISOString(),
            notificationId: r.id,
            userId: r.memberId,
          });
        return rows.map((r) => r.id);
      });
    },
  };
}
