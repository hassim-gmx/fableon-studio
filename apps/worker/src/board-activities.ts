import {
  panelEditPrompt,
  panelEditRefSlugs,
  panelPrompt,
  panelRefSlugs,
  type ShotFile,
} from "@storyforge/bible";
import {
  areaMask,
  captionLine,
  composeBoard,
  imageSize,
  patchApply,
  patchInput,
  shortAction,
} from "@storyforge/compose";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import type { Gateway } from "@storyforge/gateway";
import {
  boardReview,
  locateChange,
  PANEL_CHECK_LABELS,
  type PanelCheck,
  type PanelCheckResult,
  panelPasses,
  problemArea,
} from "@storyforge/review";
import {
  contentKey,
  type ObjectStore,
  publishProjectEvent,
  type Redis,
  sha256,
} from "@storyforge/server-kit";
import type { LibraryRef, PanelResult, StoryboardActivities } from "@storyforge/workflows";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

export interface BoardDeps {
  db: Database;
  redis: Redis;
  store: ObjectStore;
  gateway: Gateway;
  passScore: number;
}

const PANEL_SIZE = "1536x864";

const LOCATE_SYSTEM = `You find where a requested change belongs in a storyboard panel.
region: a box around everything the change must repaint, in percent of the image from the top-left ({x, y, w, h},
0 to 100). Include the whole object being changed and a little around it (for a hand: the whole hand and wrist; for a
face: the whole head). Keep it as small as that allows.
wholeFrame: true only when the change truly affects most of the image (the composition, the camera, the lighting, adding
or moving a character); then region is null.`;

const REVIEW_SYSTEM = `You are a strict continuity supervisor reviewing storyboard panels for an animated film.
For every panel listed under "Judge", grade each check pass, warn or fail against its shot spec and the references:
needed (shows the shot's beat, not a near duplicate of a neighbour), characters (exactly the cast, nobody missing or extra),
identity (faces and hair match the character references), wardrobe_props (clothes and signature props match), expression
(matches the emotion and delivery), framing (framing, camera and angle as specified), location_time (right place and time
of day), continuity (consistent with neighbouring panels: props, hands, screen direction, light), technical (anatomy, no
artefacts, 16:9), story_rules (the story rules hold), clean_frame (no text, letters, speech bubbles or watermarks).
For each check give: verdict; issue: what exactly is wrong or missing, naming the person, object or part of the frame
(for example "Theo's crook is missing from his right hand"), or "" when it passes; fix: the smallest instruction that
fixes it, written so it can be sent straight to the image model (for example "Put the wooden crook in Theo's right
hand"), or null when it passes; region: where the problem is, as percentages of the image from the top-left
({x, y, w, h}, 0 to 100), drawn tight around the problem, or null when it passes or the problem is the whole frame.
Some judged panels are edits of an earlier version; the earlier version is attached and labelled with the change that
was asked for. For those: the edit was meant to change only what was asked. A check that passed on the earlier version
stays pass unless the edit visibly broke it, so compare the two images before failing it. Do not raise new problems in
parts of the image that did not change. Check the requested change itself carefully.
score 0 to 100. note: one or two plain sentences for the creator. fixDelta: one instruction that fixes every failed
check, or null. suggestions: up to three short redraw instructions the creator can click, the first fixing every failed
or warned check together, the others fixing the most important single issue or offering an alternative; [] when the
panel passes cleanly. Plain words, no jargon, no text in the image. Panels under "Context" are neighbours shown for
continuity only; do not return results for them.`;

export function createBoardActivities(deps: BoardDeps): StoryboardActivities {
  const { db, redis, store, gateway } = deps;

  async function load(ref: LibraryRef) {
    return withTenant(db, ref.tenantId, async (tx) => {
      const bibleRows = await readBible(tx, ref.projectId);
      const project = (
        await tx.select().from(tables.project).where(eq(tables.project.id, ref.projectId)).limit(1)
      )[0];
      return {
        bible: new Map([...bibleRows].map(([p, f]) => [p, f.json])),
        capUsd: project?.budgetCapUsd ?? null,
        title: project?.name ?? "",
      };
    });
  }

  async function lockedRefs(ref: LibraryRef): Promise<Map<string, string>> {
    const rows = await withTenant(db, ref.tenantId, (tx) =>
      tx
        .select({ slug: tables.asset.slug, key: tables.assetVersion.imageKey })
        .from(tables.asset)
        .innerJoin(tables.assetVersion, eq(tables.assetVersion.id, tables.asset.lockedVersionId))
        .where(eq(tables.asset.projectId, ref.projectId)),
    );
    return new Map(rows.flatMap((r) => (r.key ? [[r.slug, r.key] as const] : [])));
  }

  async function sceneShots(ref: LibraryRef, sceneId: string) {
    return withTenant(db, ref.tenantId, (tx) =>
      tx
        .select()
        .from(tables.shot)
        .where(eq(tables.shot.sceneId, sceneId))
        .orderBy(asc(tables.shot.ordinal)),
    );
  }

  async function event(ref: LibraryRef) {
    await publishProjectEvent(redis, {
      type: "project.updated",
      projectId: ref.projectId,
      at: new Date().toISOString(),
    });
  }

  /** Checks stored on a review, read in the current or the older (verdict only) shape. */
  function storedChecks(json: unknown): [PanelCheck, PanelCheckResult][] {
    if (!json || typeof json !== "object") return [];
    return Object.entries(json as Record<string, unknown>).map(([k, v]) => [
      k as PanelCheck,
      typeof v === "string"
        ? { verdict: v as PanelCheckResult["verdict"], issue: "", fix: null, region: null }
        : (v as PanelCheckResult),
    ]);
  }

  /**
   * A panel's memory for an edit: what already passed on the version being edited, where its
   * problems are, and every change made along its version chain (oldest first).
   */
  async function editContext(ref: LibraryRef, versionId: string) {
    return withTenant(db, ref.tenantId, async (tx) => {
      const chain: { fixDelta: string | null; reviewId: string | null }[] = [];
      let id: string | null = versionId;
      for (let depth = 0; id && depth < 8; depth++) {
        const row: { parent: string | null; spec: unknown; reviewId: string | null } | undefined = (
          await tx
            .select({
              parent: tables.panelVersion.parentVersionId,
              spec: tables.panelVersion.promptSpecJson,
              reviewId: tables.panelVersion.reviewId,
            })
            .from(tables.panelVersion)
            .where(eq(tables.panelVersion.id, id))
            .limit(1)
        )[0];
        if (!row) break;
        chain.push({
          fixDelta: (row.spec as { fixDelta?: string | null } | null)?.fixDelta ?? null,
          reviewId: row.reviewId,
        });
        id = row.parent;
      }
      const reviewId = chain[0]?.reviewId;
      const review = reviewId
        ? (
            await tx
              .select({ checks: tables.review.checksJson })
              .from(tables.review)
              .where(eq(tables.review.id, reviewId))
              .limit(1)
          )[0]
        : undefined;
      const checks = storedChecks(review?.checks);
      return {
        keep: checks
          .filter(([, c]) => c.verdict === "pass")
          .map(([k]) => (PANEL_CHECK_LABELS as Partial<Record<string, string>>)[k] ?? k),
        problems: checks.filter(([, c]) => c.verdict !== "pass").map(([, c]) => c.region ?? null),
        history: [
          ...new Set(chain.map((c) => c.fixDelta).filter((x): x is string => !!x)),
        ].reverse(),
      };
    });
  }

  return {
    async boardsPrepare(ref) {
      return withTenant(db, ref.tenantId, async (tx) => {
        const scenes = await tx
          .select()
          .from(tables.scene)
          .where(eq(tables.scene.projectId, ref.projectId))
          .orderBy(asc(tables.scene.ordinal));
        return scenes.map((s) => ({
          sceneId: s.id,
          code: s.code,
          approved: s.boardStatus === "approved",
        }));
      });
    },

    async scenePanels(input) {
      const shots = await sceneShots(input, input.sceneId);
      const ids = shots.map((s) => s.currentPanelVersionId).filter((x): x is string => x !== null);
      const versions = ids.length
        ? await withTenant(db, input.tenantId, (tx) =>
            tx
              .select({
                id: tables.panelVersion.id,
                reviewId: tables.panelVersion.reviewId,
                status: tables.panelVersion.status,
              })
              .from(tables.panelVersion)
              .where(inArray(tables.panelVersion.id, ids)),
          )
        : [];
      return shots.map((s) => {
        const v = versions.find((x) => x.id === s.currentPanelVersionId);
        return {
          shotId: s.id,
          code: s.code,
          versionId: v?.id ?? null,
          reviewed: Boolean(v?.reviewId),
          pass: v?.status === "awaiting_approval" || v?.status === "approved",
        };
      });
    },

    async panelGenerate(input) {
      const { bible, capUsd } = await load(input);
      const shotRow = (
        await withTenant(db, input.tenantId, (tx) =>
          tx.select().from(tables.shot).where(eq(tables.shot.id, input.shotId)).limit(1),
        )
      )[0];
      if (!shotRow) throw new Error("Shot not found");
      const shot = bible.get(`shots/${shotRow.code}`) as ShotFile | undefined;
      if (!shot) throw new Error(`No Bible file for ${shotRow.code}`);
      const saveVersion = (v: {
        imageKey: string;
        width: number;
        height: number;
        requestHash: string;
        costUsd: number;
        spec: Record<string, unknown>;
        refRoles: string[];
      }) =>
        withTenant(db, input.tenantId, async (tx) => {
          const n = await tx
            .select({ v: sql<string>`coalesce(max(${tables.panelVersion.version}), 0)` })
            .from(tables.panelVersion)
            .where(eq(tables.panelVersion.shotId, input.shotId));
          const row = await tx
            .insert(tables.panelVersion)
            .values({
              tenantId: input.tenantId,
              shotId: input.shotId,
              version: Number(n[0]?.v ?? 0) + 1,
              parentVersionId: input.baseVersionId,
              imageKey: v.imageKey,
              width: v.width,
              height: v.height,
              quality: "low",
              promptHash: v.requestHash,
              promptSpecJson: v.spec,
              inputRefs: { refs: v.refRoles, base: input.baseVersionId },
              attempt: input.attempt,
              status: "in_review",
              costUsd: v.costUsd,
            })
            .returning({ id: tables.panelVersion.id });
          const id = row[0]?.id ?? "";
          await tx
            .update(tables.shot)
            .set({ currentPanelVersionId: id })
            .where(eq(tables.shot.id, input.shotId));
          return id;
        });
      const locked = await lockedRefs(input);
      const refs: { key: string; role: string }[] = [];
      let baseVersion: { id: string; key: string } | null = null;
      if (input.baseVersionId) {
        const b = (
          await withTenant(db, input.tenantId, (tx) =>
            tx
              .select({ id: tables.panelVersion.id, key: tables.panelVersion.imageKey })
              .from(tables.panelVersion)
              .where(eq(tables.panelVersion.id, input.baseVersionId ?? ""))
              .limit(1),
          )
        )[0];
        if (b?.key) {
          baseVersion = { id: b.id, key: b.key };
          refs.push({ key: b.key, role: "base" });
        }
      }
      // An edit copies Image 1 and changes one thing; a first draw composes from the references.
      const edit = baseVersion ? await editContext(input, baseVersion.id) : null;
      const slugs = edit
        ? panelEditRefSlugs(shot, new Set(locked.keys()))
        : panelRefSlugs(shot, new Set(locked.keys()));
      for (const slug of slugs) {
        const key = locked.get(slug);
        if (key) refs.push({ key, role: slug });
      }
      // Pilot panels as extra references for later scenes (first draws only).
      let hasPrevious = false;
      if (!edit && input.pilotSceneCode && refs.length < 7) {
        const pilot = await withTenant(db, input.tenantId, (tx) =>
          tx
            .select({
              cast: tables.shot.castSlugs,
              location: tables.shot.locationSlug,
              key: tables.panelVersion.imageKey,
            })
            .from(tables.shot)
            .innerJoin(tables.scene, eq(tables.scene.id, tables.shot.sceneId))
            .innerJoin(
              tables.panelVersion,
              eq(tables.panelVersion.id, tables.shot.currentPanelVersionId),
            )
            .where(
              and(
                eq(tables.scene.projectId, input.projectId),
                eq(tables.scene.code, input.pilotSceneCode ?? ""),
                eq(tables.scene.boardStatus, "approved"),
              ),
            ),
        );
        const best = pilot
          .filter((p) => p.location === shot.location && p.key)
          .sort(
            (a, b) =>
              b.cast.filter((c) => shot.cast.includes(c)).length -
              a.cast.filter((c) => shot.cast.includes(c)).length,
          )[0];
        if (best?.key) {
          refs.push({ key: best.key, role: "pilot" });
          hasPrevious = true;
        }
      }

      // Limit the change to an area: the one the person dragged or picked, the reviewer's problem
      // regions for an automatic fix, or else a cheap call that finds where the change belongs.
      let area = input.area ?? (edit && input.attempt > 1 ? problemArea(edit.problems) : null);
      if (!area && edit && input.fixDelta && baseVersion) {
        const found = await gateway.vision({
          tenantId: input.tenantId,
          projectId: input.projectId,
          shotId: shot.id,
          step: "panel locate",
          lane: "live",
          attempt: input.attempt,
          budget: { projectCapUsd: capUsd },
          messages: [
            { role: "system", content: LOCATE_SYSTEM },
            { role: "user", content: `Change: ${input.fixDelta}` },
          ],
          images: [{ key: baseVersion.key, detail: "low" }],
          schema: locateChange,
          schemaName: "locate_change",
          maxOutputTokens: 300,
        });
        if (!found.json.wholeFrame && found.json.region) area = problemArea([found.json.region], 2);
      }

      // Patch edit: only a crop around the area goes to the model, and its result is pasted back
      // in code, so nothing outside the area can change. Smaller images also cost less.
      if (area && edit && input.fixDelta && baseVersion) {
        const original = await store.get(baseVersion.key);
        if (original) {
          const patch = await patchInput(original, area);
          const cropKey = contentKey(input.tenantId, "patches", sha256(patch.crop), "png");
          const maskKey = contentKey(input.tenantId, "masks", sha256(patch.mask), "png");
          await store.put(cropKey, patch.crop, "image/png");
          await store.put(maskKey, patch.mask, "image/png");
          const patchRefs = [{ key: cropKey, role: "crop" }, ...refs.slice(1, 3)];
          const patchPrompt = panelEditPrompt(shot, bible, {
            change: input.fixDelta,
            keep: edit.keep,
            history: edit.history,
            masked: true,
            refCount: patchRefs.length - 1,
            crop: true,
          });
          const pres = await gateway.image({
            tenantId: input.tenantId,
            projectId: input.projectId,
            shotId: shot.id,
            step: "panel patch",
            lane: "live",
            attempt: input.attempt,
            budget: { projectCapUsd: capUsd },
            promptSpec: { prompt: patchPrompt },
            refs: patchRefs,
            mask: { key: maskKey },
            quality: "low",
            size: patch.size,
            variant: input.attempt,
          });
          const edited = await store.get(pres.imageKey);
          if (!edited) throw new Error("The edited patch was not saved");
          const png = await patchApply(original, edited, patch.box, area);
          const imageKey = contentKey(input.tenantId, "panels", sha256(png), "png");
          await store.put(imageKey, png, "image/png");
          const dims = await imageSize(png);
          return saveVersion({
            imageKey,
            width: dims.width,
            height: dims.height,
            requestHash: pres.usage.requestHash,
            costUsd: pres.usage.costUsd,
            spec: {
              prompt: patchPrompt,
              refs: patchRefs,
              fixDelta: input.fixDelta,
              area,
              patch: patch.box,
              size: patch.size,
            },
            refRoles: patchRefs.map((r) => r.role),
          });
        }
      }

      let mask: { key: string } | undefined;
      if (area && baseVersion) {
        const bytes = await store.get(baseVersion.key);
        if (bytes) {
          const { width, height } = await imageSize(bytes);
          const png = await areaMask(width, height, area);
          const key = contentKey(input.tenantId, "masks", sha256(png), "png");
          await store.put(key, png, "image/png");
          mask = { key };
        }
      }

      const prompt =
        edit && input.fixDelta
          ? panelEditPrompt(shot, bible, {
              change: input.fixDelta,
              keep: edit.keep,
              history: edit.history,
              masked: Boolean(mask),
              refCount: refs.length - 1,
            })
          : panelPrompt(shot, bible, { fixDelta: input.fixDelta, hasPrevious });
      const res = await gateway.image({
        tenantId: input.tenantId,
        projectId: input.projectId,
        shotId: shot.id,
        step: input.fixDelta ? (mask ? "panel area edit" : "panel fix") : "storyboard panel",
        lane: "live",
        attempt: input.attempt,
        budget: { projectCapUsd: capUsd },
        promptSpec: { prompt },
        refs,
        ...(mask ? { mask } : {}),
        quality: "low",
        size: PANEL_SIZE,
        variant: input.attempt,
      });
      return saveVersion({
        imageKey: res.imageKey,
        width: res.width ?? 1536,
        height: res.height ?? 864,
        requestHash: res.usage.requestHash,
        costUsd: res.usage.costUsd,
        spec: {
          prompt,
          refs,
          fixDelta: input.fixDelta,
          area: mask ? area : null,
          autoArea: Boolean(mask && !input.area),
        },
        refRoles: refs.map((r) => r.role),
      });
    },

    async boardReview(input): Promise<PanelResult[]> {
      const { bible, capUsd } = await load(input);
      const shots = await sceneShots(input, input.sceneId);
      const locked = await lockedRefs(input);
      const ids = shots.map((s) => s.currentPanelVersionId).filter((x): x is string => x !== null);
      const versions = ids.length
        ? await withTenant(db, input.tenantId, (tx) =>
            tx.select().from(tables.panelVersion).where(inArray(tables.panelVersion.id, ids)),
          )
        : [];
      const judged = new Set(input.shotIds);
      // Judge the listed panels; for a single-panel re-review include its neighbours as context.
      const order = shots
        .map((s, i) => ({ s, i }))
        .filter(
          ({ s, i }) =>
            judged.has(s.id) ||
            (input.shotIds.length < shots.length &&
              shots.slice(Math.max(0, i - 1), i + 2).some((n) => judged.has(n.id))),
        );
      const images: { key: string; detail: "low" | "high" }[] = [];
      const labels: string[] = [];
      for (const { s } of order) {
        const v = versions.find((x) => x.id === s.currentPanelVersionId);
        if (!v?.imageKey) continue;
        images.push({ key: v.imageKey, detail: judged.has(s.id) ? "high" : "low" });
        const spec = bible.get(`shots/${s.code}`) as ShotFile;
        labels.push(
          `Image ${images.length}: ${judged.has(s.id) ? "Judge" : "Context"} ${s.code} ${JSON.stringify({ framing: spec.framing, camera: spec.camera, angle: spec.angle, cast: spec.cast, location: spec.location, timeOfDay: spec.timeOfDay, action: spec.action, emotion: spec.emotion, dialogue: spec.dialogue, faces: spec.faces })}`,
        );
      }
      // Memory for edits: show the earlier version, the change that was asked for and what had
      // already passed, so a fix is judged against what it touched instead of from scratch.
      for (const { s } of order.filter(({ s }) => judged.has(s.id))) {
        const v = versions.find((x) => x.id === s.currentPanelVersionId);
        const change = (v?.promptSpecJson as { fixDelta?: string | null } | null)?.fixDelta;
        if (!v?.parentVersionId || !change) continue;
        const prev = (
          await withTenant(db, input.tenantId, (tx) =>
            tx
              .select({ key: tables.panelVersion.imageKey, checks: tables.review.checksJson })
              .from(tables.panelVersion)
              .leftJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
              .where(eq(tables.panelVersion.id, v.parentVersionId ?? ""))
              .limit(1),
          )
        )[0];
        if (!prev?.key) continue;
        const passed = storedChecks(prev.checks)
          .filter(([, c]) => c.verdict === "pass")
          .map(([k]) => k);
        images.push({ key: prev.key, detail: "low" });
        labels.push(
          `Image ${images.length}: earlier version of ${s.code}, before the edit. Change asked for: "${change}". Checks that passed on it: ${passed.join(", ") || "none recorded"}.`,
        );
      }
      const cast = [...new Set(order.flatMap(({ s }) => s.castSlugs))];
      for (const slug of ["style-frame", ...cast]) {
        const key = locked.get(slug);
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
      const r = await gateway.vision({
        tenantId: input.tenantId,
        projectId: input.projectId,
        shotId: `BOARD:${(shots[0]?.code ?? "S00").slice(0, 3)}`,
        step: "storyboard review",
        lane: "live",
        attempt: input.attempt,
        budget: { projectCapUsd: capUsd },
        messages: [
          { role: "system", content: REVIEW_SYSTEM },
          { role: "user", content: `Story rules: ${rules.join(" | ")}\n${labels.join("\n")}` },
        ],
        images,
        schema: boardReview,
        schemaName: "board_review",
        maxOutputTokens: 8000,
      });
      const out: PanelResult[] = [];
      await withTenant(db, input.tenantId, async (tx) => {
        for (const s of shots.filter((x) => judged.has(x.id))) {
          const p = r.json.panels.find((x) => x.shotId === s.code);
          const v = versions.find((x) => x.id === s.currentPanelVersionId);
          if (!p || !v) continue;
          const d = panelPasses(p, deps.passScore);
          const rev = await tx
            .insert(tables.review)
            .values({
              tenantId: input.tenantId,
              projectId: input.projectId,
              targetType: "panel_version",
              targetId: v.id,
              verdict: d.pass ? (d.warnings.length ? "warn" : "pass") : "fail",
              score: p.score,
              checksJson: p.checks,
              scoresJson: { reasons: d.reasons, warnings: d.warnings, suggestions: p.suggestions },
              note: p.note,
              fixDelta: p.fixDelta,
              model: r.usage.model,
            })
            .returning({ id: tables.review.id });
          await tx
            .update(tables.panelVersion)
            .set({ reviewId: rev[0]?.id ?? null, status: d.pass ? "awaiting_approval" : "failed" })
            .where(eq(tables.panelVersion.id, v.id));
          out.push({
            shotId: s.id,
            versionId: v.id,
            pass: d.pass,
            score: p.score,
            fixDelta: p.fixDelta ?? d.reasons.join("; "),
          });
        }
      });
      // A panel the reviewer skipped is treated as needing a person, never as passed.
      for (const s of shots.filter(
        (x) => judged.has(x.id) && !out.some((o) => o.shotId === x.id),
      )) {
        if (s.currentPanelVersionId)
          out.push({
            shotId: s.id,
            versionId: s.currentPanelVersionId,
            pass: false,
            score: 0,
            fixDelta: null,
          });
      }
      return out;
    },

    async boardCompose(input) {
      const { bible, title } = await load(input);
      const shots = await sceneShots(input, input.sceneId);
      const scene = (
        await withTenant(db, input.tenantId, (tx) =>
          tx.select().from(tables.scene).where(eq(tables.scene.id, input.sceneId)).limit(1),
        )
      )[0];
      if (!scene) throw new Error("Scene not found");
      const versions = await withTenant(db, input.tenantId, (tx) =>
        tx
          .select()
          .from(tables.panelVersion)
          .where(
            inArray(
              tables.panelVersion.id,
              shots.map((s) => s.currentPanelVersionId).filter((x): x is string => x !== null),
            ),
          ),
      );
      const panels = [];
      for (const s of shots) {
        const v = versions.find((x) => x.id === s.currentPanelVersionId);
        const bytes = v?.imageKey ? await store.get(v.imageKey) : null;
        if (!bytes) throw new Error(`Panel ${s.code} has no image yet`);
        const spec = bible.get(`shots/${s.code}`) as ShotFile;
        panels.push({
          image: bytes,
          shotId: s.code,
          framing: spec.framing,
          action: shortAction(spec.action),
          line: captionLine(spec.dialogue, spec.sound),
        });
      }
      const film = bible.get("film") as { title?: string } | undefined;
      const board = await composeBoard({
        filmTitle: film?.title ?? title,
        sceneNumber: scene.ordinal,
        sceneName: scene.name,
        panels,
      });
      const key = contentKey(input.tenantId, "boards", sha256(board.png), "png");
      await store.put(key, board.png, "image/png");
      const id = await withTenant(db, input.tenantId, async (tx) => {
        const n = await tx
          .select({ v: sql<string>`coalesce(max(${tables.boardVersion.version}), 0)` })
          .from(tables.boardVersion)
          .where(eq(tables.boardVersion.sceneId, input.sceneId));
        const row = await tx
          .insert(tables.boardVersion)
          .values({
            tenantId: input.tenantId,
            sceneId: input.sceneId,
            version: Number(n[0]?.v ?? 0) + 1,
            imageKey: key,
            panelVersionIds: shots.map((s) => s.currentPanelVersionId ?? ""),
            layout: board.layout,
            status: "awaiting_approval",
          })
          .returning({ id: tables.boardVersion.id });
        return row[0]?.id ?? "";
      });
      await event(input);
      return id;
    },

    async panelRevert(input) {
      await withTenant(db, input.tenantId, async (tx) => {
        const v = await tx
          .select({ id: tables.panelVersion.id })
          .from(tables.panelVersion)
          .where(
            and(
              eq(tables.panelVersion.id, input.versionId),
              eq(tables.panelVersion.shotId, input.shotId),
            ),
          )
          .limit(1);
        if (!v[0]) throw new Error("That version does not belong to this shot");
        await tx
          .update(tables.shot)
          .set({ currentPanelVersionId: input.versionId })
          .where(eq(tables.shot.id, input.shotId));
      });
    },

    async panelAccept(input) {
      await withTenant(db, input.tenantId, async (tx) => {
        const v = await tx
          .select({ id: tables.panelVersion.id, verdict: tables.review.verdict })
          .from(tables.panelVersion)
          .leftJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
          .where(
            and(
              eq(tables.panelVersion.id, input.versionId),
              eq(tables.panelVersion.shotId, input.shotId),
            ),
          )
          .limit(1);
        if (!v[0]) return;
        await tx
          .update(tables.panelVersion)
          .set({ status: "approved" })
          .where(eq(tables.panelVersion.id, input.versionId));
        // Idempotent: a retried activity finds the audit row and does not add a second one.
        const done = await tx
          .select({ id: tables.approval.id })
          .from(tables.approval)
          .where(
            and(
              eq(tables.approval.entityType, "panel"),
              eq(tables.approval.versionId, input.versionId),
            ),
          )
          .limit(1);
        if (done[0]) return;
        await tx.insert(tables.approval).values({
          tenantId: input.tenantId,
          projectId: input.projectId,
          entityType: "panel",
          entityId: input.shotId,
          versionId: input.versionId,
          decision: "approved",
          comment:
            v[0].verdict === "fail" || !v[0].verdict ? "Approved over failed AI review" : null,
          actorMemberId: input.memberId,
        });
      });
      await event(input);
    },

    async boardStatus(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .update(tables.scene)
          .set({ boardStatus: input.status, boardNote: input.note })
          .where(eq(tables.scene.id, input.sceneId)),
      );
      await event(input);
    },

    async boardApprove(input) {
      await withTenant(db, input.tenantId, async (tx) => {
        const board = (
          await tx
            .select()
            .from(tables.boardVersion)
            .where(eq(tables.boardVersion.sceneId, input.sceneId))
            .orderBy(desc(tables.boardVersion.version))
            .limit(1)
        )[0];
        await tx
          .update(tables.scene)
          .set({ boardStatus: "approved", boardNote: null })
          .where(eq(tables.scene.id, input.sceneId));
        if (board) {
          await tx
            .update(tables.boardVersion)
            .set({ status: "approved" })
            .where(eq(tables.boardVersion.id, board.id));
          await tx
            .update(tables.panelVersion)
            .set({ status: "approved" })
            .where(inArray(tables.panelVersion.id, board.panelVersionIds));
          await tx.insert(tables.approval).values({
            tenantId: input.tenantId,
            projectId: input.projectId,
            entityType: "board",
            entityId: input.sceneId,
            versionId: board.id,
            decision: "approved",
            comment: input.overridden?.length
              ? `Approved over failed AI review: ${input.overridden.join(", ")}`
              : null,
            actorMemberId: input.memberId,
          });
        }
        await tx
          .update(tables.project)
          .set({ updatedAt: new Date() })
          .where(and(eq(tables.project.id, input.projectId), isNotNull(tables.project.id)));
      });
      await event(input);
    },
  };
}
