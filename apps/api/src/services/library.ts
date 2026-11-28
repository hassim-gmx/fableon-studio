import { libraryImageCount, libraryPlan } from "@storyforge/bible";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import { Pricing } from "@storyforge/gateway/pricing";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { assetWorkflowIdFor, libraryWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

const pricing = new Pricing();
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.6-sunburst";
/** Rough review cost per image (low-detail vision call), for the pre-click estimate only. */
const REVIEW_ESTIMATE_USD = 0.006;

export interface LibraryVersionView {
  id: string;
  version: number;
  quality: string | null;
  source: string;
  url: string | null;
  width: number | null;
  height: number | null;
  costUsd: number;
  review: {
    verdict: string;
    score: number;
    note: string;
    attributes: { name: string; verdict: string; note: string }[];
  } | null;
}

export interface LibraryAssetView {
  id: string;
  kind: string;
  slug: string;
  name: string;
  status: string;
  note: string | null;
  /** Names of references that must be approved before this one is drawn (empty when free to run). */
  waitingFor: string[];
  currentVersionId: string | null;
  lockedVersionId: string | null;
  versions: LibraryVersionView[];
}

export interface LibraryView {
  started: boolean;
  /** False when a started library stopped (outage); the screen offers Resume library. */
  running: boolean;
  planApproved: boolean;
  canEdit: boolean;
  estimate: { images: number; finals: number; finalQuality: string; usd: number };
  spentUsd: number;
  assets: LibraryAssetView[];
}

export async function getLibrary(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
  lockQuality: "low" | "medium" | "high" = "medium",
  temporal?: TemporalClient,
): Promise<LibraryView> {
  const data = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const plan = (
      await tx
        .select({ status: tables.plan.status })
        .from(tables.plan)
        .where(eq(tables.plan.projectId, projectId))
        .orderBy(desc(tables.plan.version))
        .limit(1)
    )[0];
    const bible = await readBible(tx, projectId);
    const specs = libraryPlan(new Map([...bible].map(([p, f]) => [p, f.json])));
    const assets = await tx
      .select()
      .from(tables.asset)
      .where(eq(tables.asset.projectId, projectId))
      .orderBy(tables.asset.createdAt);
    const ids = assets.map((a) => a.id);
    const versions = ids.length
      ? await tx
          .select({ v: tables.assetVersion, r: tables.review })
          .from(tables.assetVersion)
          .leftJoin(tables.review, eq(tables.review.id, tables.assetVersion.reviewId))
          .where(inArray(tables.assetVersion.assetId, ids))
          .orderBy(desc(tables.assetVersion.version))
      : [];
    const spent = await tx.execute<{ total: string | null }>(
      sql`select coalesce(sum(cost_usd), 0) as total from usage_log where project_id = ${projectId} and (shot_id like 'LIBRARY:%' or shot_id = 'STYLE')`,
    );
    return { access, plan, specs, assets, versions, spent: Number(spent.rows[0]?.total ?? 0) };
  });

  const counts = libraryImageCount(data.specs);
  const usd =
    (counts.low * pricing.imageEstimateMicros(IMAGE_MODEL, "low") +
      (lockQuality === "low"
        ? 0
        : counts.high * pricing.imageEstimateMicros(IMAGE_MODEL, lockQuality))) /
      1_000_000 +
    counts.reviews * REVIEW_ESTIMATE_USD;

  // Show the latest few versions per asset (candidates and history); signed URLs live minutes.
  const assets: LibraryAssetView[] = [];
  for (const a of data.assets) {
    const own = data.versions.filter((x) => x.v.assetId === a.id).slice(0, 6);
    const versions: LibraryVersionView[] = [];
    for (const { v, r } of own) {
      versions.push({
        id: v.id,
        version: v.version,
        quality: v.quality,
        source: v.source,
        url: v.imageKey ? await store.presignGet(v.imageKey, 600) : null,
        width: v.width,
        height: v.height,
        costUsd: v.costUsd,
        review: r
          ? {
              verdict: r.verdict,
              score: r.score,
              note: r.note,
              attributes: (r.checksJson ?? []) as { name: string; verdict: string; note: string }[],
            }
          : null,
      });
    }
    assets.push({
      id: a.id,
      kind: a.kind,
      slug: a.slug,
      name: a.name,
      status: a.status,
      note: a.statusNote,
      waitingFor:
        a.status === "queued"
          ? (data.specs.find((s) => s.slug === a.slug && s.kind === a.kind)?.dependsOn ?? [])
              .map((d) => data.assets.find((x) => x.slug === d))
              .filter((d) => d !== undefined && d.status !== "approved")
              .map((d) => d?.name ?? "")
          : [],
      currentVersionId: a.currentVersionId,
      lockedVersionId: a.lockedVersionId,
      versions,
    });
  }

  return {
    started: data.assets.length > 0,
    running: data.assets.length > 0 && temporal ? await libraryRunning(temporal, projectId) : false,
    planApproved: data.plan?.status === "approved",
    canEdit: data.access.canEdit,
    estimate: {
      images: counts.low,
      finals: lockQuality === "low" ? 0 : counts.high,
      finalQuality: lockQuality,
      usd: Math.round(usd * 100) / 100,
    },
    spentUsd: data.spent,
    assets,
  };
}

export async function startLibrary(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  queuePrefix: string,
  maxAttempts: number,
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can start the library.");
    const plan = (
      await tx
        .select({ status: tables.plan.status })
        .from(tables.plan)
        .where(eq(tables.plan.projectId, projectId))
        .orderBy(desc(tables.plan.version))
        .limit(1)
    )[0];
    if (plan?.status !== "approved")
      throw new HttpError(409, "Approve the plan before drawing the library.");
  });
  try {
    await temporal.workflow.start("libraryWorkflow", {
      taskQueue: taskQueue(queuePrefix, "workflows"),
      workflowId: libraryWorkflowId(projectId),
      args: [{ tenantId: principal.tenantId, projectId, queuePrefix, maxAttempts }],
      // A run that stopped (failed or terminated) can be resumed; a running one is left alone.
      workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowExecutionAlreadyStartedError") return;
    throw err;
  }
}

export async function decideAsset(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  assetId: string,
  d: {
    decision: "approve" | "reject";
    versionId?: string | undefined;
    comment?: string | undefined;
  },
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can approve library references.");
    const a = (
      await tx
        .select({ status: tables.asset.status })
        .from(tables.asset)
        .where(and(eq(tables.asset.id, assetId), eq(tables.asset.projectId, projectId)))
        .limit(1)
    )[0];
    if (!a) throw new HttpError(404, "That reference does not exist.");
    if (a.status === "approved") throw new HttpError(409, "That reference is already approved.");
    if (!["awaiting_approval", "needs_human"].includes(a.status))
      throw new HttpError(409, "That reference is still being drawn or reviewed.");
    if (d.versionId) {
      const v = await tx
        .select({ id: tables.assetVersion.id })
        .from(tables.assetVersion)
        .where(
          and(eq(tables.assetVersion.id, d.versionId), eq(tables.assetVersion.assetId, assetId)),
        )
        .limit(1);
      if (!v[0]) throw new HttpError(404, "That version does not belong to this reference.");
    }
  });
  await signalAsset(temporal, assetId, { ...d, memberId: principal.memberId });
  if (d.decision === "approve")
    await withTenant(db, principal.tenantId, async (tx) => {
      const a = (
        await tx
          .select({ name: tables.asset.name })
          .from(tables.asset)
          .where(eq(tables.asset.id, assetId))
          .limit(1)
      )[0];
      await auditProject(tx, {
        tenantId: principal.tenantId,
        actorMemberId: principal.memberId,
        action: "library.approved",
        entityType: "asset",
        entityId: assetId,
        projectId,
        detail: { name: a?.name ?? "", count: 1 },
      });
    });
  await markWorking(
    db,
    redis,
    principal,
    projectId,
    [assetId],
    d.decision === "approve" ? APPROVING : REDRAWING,
  );
}

/** Deliver a decision; a stopped library run is a clear 409, not a 500. */
async function signalAsset(
  temporal: TemporalClient,
  assetId: string,
  decision: Record<string, unknown>,
): Promise<void> {
  try {
    await temporal.workflow.getHandle(assetWorkflowIdFor(assetId)).signal("decide", decision);
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowNotFoundError") {
      throw new HttpError(409, "The library run stopped. Click Resume library, then try again.");
    }
    throw err;
  }
}

/** Whether the library workflow is running now (it can stop after an outage and be resumed). */
export async function libraryRunning(
  temporal: TemporalClient,
  projectId: string,
): Promise<boolean> {
  try {
    const d = await temporal.workflow.getHandle(libraryWorkflowId(projectId)).describe();
    return d.status.name === "RUNNING";
  } catch {
    return false;
  }
}

const APPROVING = "Approved. Drawing the final version…";
const REDRAWING = "Redrawing with your change…";

/**
 * Show the decision straight away: the workflow takes a little while (final re-render, caption),
 * and the screen must never look as if nothing happened.
 */
async function markWorking(
  db: Database,
  redis: Redis,
  principal: Principal,
  projectId: string,
  assetIds: string[],
  note: string,
): Promise<void> {
  if (assetIds.length === 0) return;
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.asset)
      .set({ status: "generating", statusNote: note })
      .where(and(eq(tables.asset.projectId, projectId), inArray(tables.asset.id, assetIds))),
  );
  for (const assetId of assetIds) {
    await publishProjectEvent(redis, {
      type: "asset.updated",
      projectId,
      at: new Date().toISOString(),
      assetId,
      status: "generating",
    });
  }
}

/** Approve every reference of one category that is waiting and passed review. */
export async function approveCategory(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  kind: string,
): Promise<{ approved: number }> {
  const ids = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can approve library references.");
    const rows = await tx
      .select({ id: tables.asset.id })
      .from(tables.asset)
      .where(
        and(
          eq(tables.asset.projectId, projectId),
          sql`${tables.asset.kind}::text = ${kind}`,
          eq(tables.asset.status, "awaiting_approval"),
        ),
      );
    return rows.map((r) => r.id);
  });
  // Show the decision first (one update), then deliver the signals in parallel.
  await markWorking(db, redis, principal, projectId, ids, APPROVING);
  const results = await Promise.allSettled(
    ids.map((id) =>
      signalAsset(temporal, id, { decision: "approve", memberId: principal.memberId }),
    ),
  );
  const failed = ids.filter((_, i) => results[i]?.status === "rejected");
  if (failed.length > 0) {
    // Put back the ones whose workflow could not take the decision, so they can be approved again.
    await withTenant(db, principal.tenantId, (tx) =>
      tx
        .update(tables.asset)
        .set({ status: "awaiting_approval", statusNote: null })
        .where(and(eq(tables.asset.projectId, projectId), inArray(tables.asset.id, failed))),
    );
  }
  const approved = ids.length - failed.length;
  if (approved > 0)
    await withTenant(db, principal.tenantId, (tx) =>
      auditProject(tx, {
        tenantId: principal.tenantId,
        actorMemberId: principal.memberId,
        action: "library.approved",
        entityType: "project",
        entityId: projectId,
        projectId,
        detail: { count: approved, kind },
      }),
    );
  return { approved };
}

export async function registerUploadedReference(
  db: Database,
  store: ObjectStore,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  assetId: string,
  key: string,
): Promise<void> {
  if (!key.startsWith(`tenants/${principal.tenantId}/uploads/${assetId}/`))
    throw new HttpError(404, "That upload does not belong to this reference.");
  const bytes = await store.get(key);
  if (!bytes) throw new HttpError(409, "The image has not finished uploading yet.");
  const png = bytes
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpg) {
    await store.delete(key);
    throw new HttpError(422, "Upload a PNG or JPEG image.");
  }
  const versionId = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can upload references.");
    const v = await tx
      .select({ n: sql<string>`coalesce(max(${tables.assetVersion.version}), 0)` })
      .from(tables.assetVersion)
      .where(eq(tables.assetVersion.assetId, assetId));
    const row = await tx
      .insert(tables.assetVersion)
      .values({
        tenantId: principal.tenantId,
        assetId,
        version: Number(v[0]?.n ?? 0) + 1,
        source: "uploaded",
        imageKey: key,
        quality: "high",
        status: "in_review",
      })
      .returning({ id: tables.assetVersion.id });
    await tx.update(tables.asset).set({ source: "uploaded" }).where(eq(tables.asset.id, assetId));
    return row[0]?.id ?? "";
  });
  try {
    await temporal.workflow
      .getHandle(assetWorkflowIdFor(assetId))
      .signal("uploaded", { versionId });
  } catch (err) {
    // Not started yet: the asset workflow picks the upload up when its turn comes.
    if (!(err instanceof Error && err.name === "WorkflowNotFoundError")) throw err;
  }
}
