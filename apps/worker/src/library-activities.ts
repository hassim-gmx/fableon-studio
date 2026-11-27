import {
  type AssetSpec,
  assetPrompt,
  assetRefSlugs,
  libraryPlan,
  reviewChecklist,
  STYLE_SLUG,
} from "@storyforge/bible";
import { type Database, readBible, tables, withTenant, writeBibleFiles } from "@storyforge/db";
import type { Gateway } from "@storyforge/gateway";
import { assetPasses, assetReview, visualCaption } from "@storyforge/review";
import { publishProjectEvent, type Redis } from "@storyforge/server-kit";
import type { CandidateResult, LibraryActivities, LibraryRef } from "@storyforge/workflows";
import { and, eq, inArray, sql } from "drizzle-orm";

export interface LibraryDeps {
  db: Database;
  redis: Redis;
  gateway: Gateway;
  passScore: number;
  /** "low" keeps the approved draft as the reference (no re-render). */
  lockQuality: "low" | "medium" | "high";
}

/** Usage tag: the style frame is shared (STYLE), everything else is LIBRARY:<slug>. */
const tagFor = (slug: string): string => (slug === STYLE_SLUG ? "STYLE" : `LIBRARY:${slug}`);

const REVIEW_SYSTEM = `You are a strict continuity supervisor for an animated film, checking one library reference image.
Grade every checklist item as pass, warn or fail with a short note. A fail means the item is missing or wrong.
Also report: oneSubject (exactly one main subject), cleanFrame (no text, letters or watermarks), matchesStyle (same broad style family as the style frame: painted vs photographic, palette warmth, brushwork. A character or prop on a plain background is expected to look simpler than a landscape; do not count that against it).
verdict is fail only when a checklist item fails or there is text in the image.
score is 0 to 100 for overall fitness as a reference. note: one or two plain sentences for the creator.
fixDelta: the smallest instruction that would fix the failures, or null when nothing needs fixing.`;

export function createLibraryActivities(deps: LibraryDeps): LibraryActivities {
  const { db, redis, gateway } = deps;

  async function context(ref: LibraryRef & { assetId: string }) {
    return withTenant(db, ref.tenantId, async (tx) => {
      const asset = (
        await tx.select().from(tables.asset).where(eq(tables.asset.id, ref.assetId)).limit(1)
      )[0];
      if (!asset) throw new Error("Asset not found");
      const bibleRows = await readBible(tx, ref.projectId);
      const bible = new Map([...bibleRows].map(([p, f]) => [p, f.json]));
      const spec = libraryPlan(bible).find((s) => s.slug === asset.slug && s.kind === asset.kind);
      if (!spec) throw new Error(`No library spec for ${asset.slug}`);
      const project = (
        await tx
          .select({ cap: tables.project.budgetCapUsd })
          .from(tables.project)
          .where(eq(tables.project.id, ref.projectId))
          .limit(1)
      )[0];
      const bibleVersions = Object.fromEntries(
        [...bibleRows]
          .filter(([p]) => p === spec.biblePath || p === "style")
          .map(([p, f]) => [p, f.version]),
      );
      return { asset, bible, spec, capUsd: project?.cap ?? null, bibleVersions };
    });
  }

  /** Locked reference images for the slugs this asset depends on, in priority order. */
  async function refsFor(
    ref: LibraryRef,
    spec: AssetSpec,
  ): Promise<{ key: string; role: string; versionId: string }[]> {
    const slugs = assetRefSlugs(spec);
    if (slugs.length === 0) return [];
    return withTenant(db, ref.tenantId, async (tx) => {
      const rows = await tx
        .select({
          slug: tables.asset.slug,
          versionId: tables.assetVersion.id,
          key: tables.assetVersion.imageKey,
        })
        .from(tables.asset)
        .innerJoin(tables.assetVersion, eq(tables.assetVersion.id, tables.asset.lockedVersionId))
        .where(and(eq(tables.asset.projectId, ref.projectId), inArray(tables.asset.slug, slugs)));
      return slugs.flatMap((s) => {
        const r = rows.find((x) => x.slug === s);
        return r?.key
          ? [{ key: r.key, role: s === STYLE_SLUG ? "style" : "reference", versionId: r.versionId }]
          : [];
      });
    });
  }

  async function publish(ref: LibraryRef & { assetId: string }, status: string): Promise<void> {
    await publishProjectEvent(redis, {
      type: "asset.updated",
      projectId: ref.projectId,
      at: new Date().toISOString(),
      assetId: ref.assetId,
      status: status as "approved",
    });
  }

  async function nextVersion(ref: LibraryRef & { assetId: string }): Promise<number> {
    const r = await withTenant(db, ref.tenantId, (tx) =>
      tx
        .select({ v: sql<string>`coalesce(max(${tables.assetVersion.version}), 0)` })
        .from(tables.assetVersion)
        .where(eq(tables.assetVersion.assetId, ref.assetId)),
    );
    return Number(r[0]?.v ?? 0) + 1;
  }

  return {
    async libraryPrepare(ref) {
      return withTenant(db, ref.tenantId, async (tx) => {
        const bibleRows = await readBible(tx, ref.projectId);
        const specs = libraryPlan(new Map([...bibleRows].map(([p, f]) => [p, f.json])));
        for (const s of specs) {
          await tx
            .insert(tables.asset)
            .values({
              tenantId: ref.tenantId,
              projectId: ref.projectId,
              kind: s.kind,
              slug: s.slug,
              name: s.name,
              biblePath: s.biblePath,
              status: "queued",
            })
            .onConflictDoNothing({
              target: [tables.asset.projectId, tables.asset.kind, tables.asset.slug],
            });
        }
        const rows = await tx
          .select()
          .from(tables.asset)
          .where(eq(tables.asset.projectId, ref.projectId));
        // The current version's own review decides whether a resumed asset passed. Any asset with
        // a reviewed image is resumed as is, including one whose run stopped mid-approval: its
        // image is kept and the creator approves again, so nothing is redrawn or paid twice.
        const currentIds = rows
          .map((r) => r.currentVersionId)
          .filter((x): x is string => x !== null);
        const versions = currentIds.length
          ? await tx
              .select({
                id: tables.assetVersion.id,
                status: tables.assetVersion.status,
                reviewId: tables.assetVersion.reviewId,
              })
              .from(tables.assetVersion)
              .where(inArray(tables.assetVersion.id, currentIds))
          : [];
        return specs.flatMap((s) => {
          const row = rows.find((r) => r.slug === s.slug && r.kind === s.kind);
          return row
            ? [
                {
                  assetId: row.id,
                  slug: s.slug,
                  kind: s.kind,
                  dependsOn: s.dependsOn,
                  candidates: s.candidates,
                  lock: s.lock,
                  locked: row.lockedVersionId !== null,
                  resume: (() => {
                    if (row.lockedVersionId !== null || !row.currentVersionId) return null;
                    const v = versions.find((x) => x.id === row.currentVersionId);
                    if (!v?.reviewId) return null;
                    return { versionId: v.id, pass: v.status === "awaiting_approval" };
                  })(),
                },
              ]
            : [];
        });
      });
    },

    async assetGenerate(input) {
      const { asset, bible, spec, capUsd, bibleVersions } = await context(input);
      const refs = await refsFor(input, spec);
      let baseKey: string | null = null;
      if (input.baseVersionId) {
        const base = await withTenant(db, input.tenantId, (tx) =>
          tx
            .select({ key: tables.assetVersion.imageKey })
            .from(tables.assetVersion)
            .where(eq(tables.assetVersion.id, input.baseVersionId ?? ""))
            .limit(1),
        );
        baseKey = base[0]?.key ?? null;
      }
      const prompt = assetPrompt(spec, bible, input.fixDelta);
      const allRefs = [
        ...(baseKey ? [{ key: baseKey, role: "base" }] : []),
        ...refs.map((r) => ({ key: r.key, role: r.role })),
      ];
      // Candidates are drawn in parallel; the gateway's rate limiter keeps the account within limits.
      const results = await Promise.all(
        Array.from({ length: input.candidates }, (_, i) =>
          gateway.image({
            tenantId: input.tenantId,
            projectId: input.projectId,
            shotId: tagFor(asset.slug),
            step: input.fixDelta ? "library fix" : "library draft",
            lane: "live",
            attempt: input.attempt,
            budget: { projectCapUsd: capUsd },
            promptSpec: { prompt },
            refs: allRefs,
            quality: "low",
            size: spec.size,
            variant: input.attempt * 10 + i,
          }),
        ),
      );
      const first = await nextVersion(input);
      const ids = await withTenant(db, input.tenantId, async (tx) => {
        const rows = await tx
          .insert(tables.assetVersion)
          .values(
            results.map((res, i) => ({
              tenantId: input.tenantId,
              assetId: asset.id,
              version: first + i,
              source: baseKey ? ("edited" as const) : ("generated" as const),
              parentVersionId: input.baseVersionId,
              imageKey: res.imageKey,
              width: res.width,
              height: res.height,
              quality: "low" as const,
              promptHash: res.usage.requestHash,
              promptSpecJson: { prompt, refs: allRefs, fixDelta: input.fixDelta },
              inputRefs: {
                bible: bibleVersions,
                refs: refs.map((r) => r.versionId),
                base: input.baseVersionId,
              },
              attempt: input.attempt,
              status: "in_review" as const,
              costUsd: res.usage.costUsd,
            })),
          )
          .returning({ id: tables.assetVersion.id });
        return rows.map((r) => r.id);
      });
      return ids;
    },

    async assetReview(input): Promise<CandidateResult> {
      const { asset, bible, spec, capUsd } = await context(input);
      const version = (
        await withTenant(db, input.tenantId, (tx) =>
          tx
            .select()
            .from(tables.assetVersion)
            .where(eq(tables.assetVersion.id, input.versionId))
            .limit(1),
        )
      )[0];
      if (!version?.imageKey) throw new Error("Version has no image");
      // Reference images the reviewer compares against: the character for a face, the location
      // for a lighting variant, and the style frame for everything.
      const refs = spec.kind === "style" ? [] : await refsFor(input, spec);
      const refLabel = (r: { role: string }, n: number) =>
        r.role === "style"
          ? `Image ${n} is the locked style frame.`
          : `Image ${n} is the locked ${spec.kind === "environment" ? "location" : "character"} reference: the candidate must match it.`;
      const checklist = reviewChecklist(spec, bible);
      const r = await gateway.vision({
        tenantId: input.tenantId,
        projectId: input.projectId,
        shotId: tagFor(asset.slug),
        step: "library review",
        lane: "live",
        attempt: input.attempt,
        budget: { projectCapUsd: capUsd },
        messages: [
          { role: "system", content: REVIEW_SYSTEM },
          {
            role: "user",
            content: `Asset: ${spec.name} (${spec.kind}).\nChecklist:\n- ${checklist.join("\n- ")}\nImage 1 is the candidate. ${refs.map((r, i) => refLabel(r, i + 2)).join(" ")}`,
          },
        ],
        images: [
          {
            key: version.imageKey,
            detail: spec.kind === "character" || spec.kind === "expression_sheet" ? "high" : "low",
          },
          ...refs.map((r) => ({
            key: r.key,
            detail: r.role === "style" ? ("low" as const) : ("high" as const),
          })),
        ],
        schema: assetReview,
        schemaName: "asset_review",
        maxOutputTokens: 1500,
      });
      const decision = assetPasses(r.json, {
        singleSubject: spec.singleSubject,
        passScore: deps.passScore,
      });
      await withTenant(db, input.tenantId, async (tx) => {
        const rev = await tx
          .insert(tables.review)
          .values({
            tenantId: input.tenantId,
            projectId: input.projectId,
            targetType: "asset_version",
            targetId: input.versionId,
            verdict: decision.pass ? "pass" : r.json.verdict === "pass" ? "warn" : r.json.verdict,
            score: r.json.score,
            checksJson: r.json.attributes,
            scoresJson: {
              oneSubject: r.json.oneSubject,
              cleanFrame: r.json.cleanFrame,
              matchesStyle: r.json.matchesStyle,
              reasons: decision.reasons,
            },
            note: r.json.note,
            fixDelta: r.json.fixDelta,
            model: r.usage.model,
          })
          .returning({ id: tables.review.id });
        await tx
          .update(tables.assetVersion)
          .set({
            reviewId: rev[0]?.id ?? null,
            status: decision.pass ? "awaiting_approval" : "failed",
          })
          .where(eq(tables.assetVersion.id, input.versionId));
      });
      return {
        versionId: input.versionId,
        pass: decision.pass,
        score: r.json.score,
        fixDelta: r.json.fixDelta ?? decision.reasons.join("; "),
      };
    },

    async assetUploadedVersion(input) {
      const rows = await withTenant(db, input.tenantId, (tx) =>
        tx
          .select({ id: tables.assetVersion.id })
          .from(tables.assetVersion)
          .where(
            and(
              eq(tables.assetVersion.assetId, input.assetId),
              eq(tables.assetVersion.source, "uploaded"),
              sql`${tables.assetVersion.reviewId} is null`,
            ),
          )
          .orderBy(sql`${tables.assetVersion.version} desc`)
          .limit(1),
      );
      return rows[0]?.id ?? null;
    },

    async assetStatus(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .update(tables.asset)
          .set({
            status: input.status,
            ...(input.currentVersionId ? { currentVersionId: input.currentVersionId } : {}),
            statusNote: input.note,
          })
          .where(eq(tables.asset.id, input.assetId)),
      );
      await publish(input, input.status);
    },

    async assetLock(input) {
      const { asset, bible, spec, capUsd, bibleVersions } = await context(input);
      const approved = (
        await withTenant(db, input.tenantId, (tx) =>
          tx
            .select()
            .from(tables.assetVersion)
            .where(eq(tables.assetVersion.id, input.versionId))
            .limit(1),
        )
      )[0];
      if (!approved?.imageKey) throw new Error("Approved version has no image");
      let lockedId = approved.id;
      let lockedKey = approved.imageKey;

      if (input.lock && approved.quality !== deps.lockQuality) {
        // Final-quality re-render of the approved image: same composition, sharper.
        const res = await gateway.image({
          tenantId: input.tenantId,
          projectId: input.projectId,
          shotId: tagFor(asset.slug),
          step: "library lock",
          lane: "live",
          attempt: 1,
          budget: { projectCapUsd: capUsd },
          promptSpec: {
            prompt: `${assetPrompt(spec, bible, null)}\n[TASK] Re-render the attached base image at full quality. Keep the composition, faces, clothing, colours and every detail exactly the same.`,
          },
          refs: [{ key: approved.imageKey, role: "base" }],
          quality: deps.lockQuality,
          size: spec.size,
        });
        const nv = await nextVersion(input);
        const row = await withTenant(db, input.tenantId, (tx) =>
          tx
            .insert(tables.assetVersion)
            .values({
              tenantId: input.tenantId,
              assetId: asset.id,
              version: nv,
              source: "edited",
              parentVersionId: approved.id,
              imageKey: res.imageKey,
              width: res.width,
              height: res.height,
              quality: deps.lockQuality,
              promptHash: res.usage.requestHash,
              inputRefs: { bible: bibleVersions, base: approved.id },
              attempt: 1,
              status: "approved",
              costUsd: res.usage.costUsd,
            })
            .returning({ id: tables.assetVersion.id }),
        );
        lockedId = row[0]?.id ?? approved.id;
        lockedKey = res.imageKey;
      }

      // Caption write-back: prompts and reviews from now on describe the image that exists.
      let caption: string | null = null;
      if (
        spec.kind === "character" ||
        spec.kind === "extra" ||
        spec.kind === "location" ||
        spec.kind === "style"
      ) {
        const c = await gateway.vision({
          tenantId: input.tenantId,
          projectId: input.projectId,
          shotId: tagFor(asset.slug),
          step: "library caption",
          lane: "live",
          budget: { projectCapUsd: capUsd },
          messages: [
            {
              role: "system",
              content:
                "Describe this approved reference image precisely for an image generator: visible features, colours, clothing, props, layout and light. Plain sentences, no opinions.",
            },
            { role: "user", content: `Reference: ${spec.name}.` },
          ],
          images: [{ key: lockedKey, detail: "high" }],
          schema: visualCaption,
          schemaName: "visual_caption",
          maxOutputTokens: 600,
        });
        caption = c.json.caption;
      }

      await withTenant(db, input.tenantId, async (tx) => {
        await tx
          .update(tables.assetVersion)
          .set({ status: "approved" })
          .where(eq(tables.assetVersion.id, approved.id));
        await tx
          .update(tables.asset)
          .set({
            status: "approved",
            currentVersionId: lockedId,
            lockedVersionId: lockedId,
            statusNote: null,
          })
          .where(eq(tables.asset.id, asset.id));
        await tx.insert(tables.approval).values({
          tenantId: input.tenantId,
          projectId: input.projectId,
          entityType: "asset",
          entityId: asset.id,
          versionId: lockedId,
          decision: "approved",
          actorMemberId: input.memberId,
        });
        if (caption && spec.kind !== "style") {
          const file = bible.get(spec.biblePath) as Record<string, unknown> | undefined;
          if (file) {
            const refs = {
              ...((file.refs as Record<string, string> | undefined) ?? {}),
              main: lockedId,
            };
            await writeBibleFiles(tx, {
              tenantId: input.tenantId,
              projectId: input.projectId,
              files: new Map([[spec.biblePath, { ...file, visualCaption: caption, refs }]]),
              memberId: input.memberId,
            });
          }
        } else if (spec.kind === "style") {
          const style = bible.get("style") as Record<string, unknown> | undefined;
          if (style)
            await writeBibleFiles(tx, {
              tenantId: input.tenantId,
              projectId: input.projectId,
              files: new Map([["style", { ...style, lockedStyleFrameId: lockedId }]]),
              memberId: input.memberId,
            });
        }
      });
      await publish(input, "approved");
    },
  };
}
