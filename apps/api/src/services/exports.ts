import { costPerShot, type ShotInfo } from "@storyforge/compose/report";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { exportWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { getAccess } from "./projects";

/** Export and hand-off (KICKOFF Phase 8) and the cost dashboard. */

export type Track = "voice" | "video";

export interface ExportView {
  id: string;
  status: string;
  note: string | null;
  createdAt: string;
  completedAt: string | null;
  sizeBytes: number | null;
  files: number | null;
  leftOut: string[];
  downloadUrl: string | null;
  manifestUrl: string | null;
  deliveries: { track: string; status: string; at: string; code: number | null }[];
}

export async function listExports(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
): Promise<{
  items: ExportView[];
  canEdit: boolean;
  tracks: { track: string; url: string }[];
  canManageTracks: boolean;
}> {
  const data = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const rows = await tx
      .select()
      .from(tables.exportJob)
      .where(eq(tables.exportJob.projectId, projectId))
      .orderBy(desc(tables.exportJob.createdAt))
      .limit(5);
    const endpoints = await tx
      .select()
      .from(tables.webhookEndpoint)
      .where(eq(tables.webhookEndpoint.active, true))
      .orderBy(asc(tables.webhookEndpoint.track));
    const deliveries = rows.length
      ? await tx
          .select({ d: tables.webhookDelivery, track: tables.webhookEndpoint.track })
          .from(tables.webhookDelivery)
          .innerJoin(
            tables.webhookEndpoint,
            eq(tables.webhookEndpoint.id, tables.webhookDelivery.endpointId),
          )
          .where(sql`${tables.webhookDelivery.payload}->>'exportId' in ${rows.map((r) => r.id)}`)
          .orderBy(desc(tables.webhookDelivery.createdAt))
      : [];
    return { access, rows, endpoints, deliveries };
  });
  const items: ExportView[] = [];
  for (const r of data.rows) {
    const summary = (r.summaryJson ?? {}) as { files?: number; leftOut?: string[] };
    items.push({
      id: r.id,
      status: r.status,
      note: r.statusNote,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      sizeBytes: r.sizeBytes,
      files: summary.files ?? null,
      leftOut: summary.leftOut ?? [],
      downloadUrl:
        r.status === "ready" && r.objectKey
          ? await store.presignGet(
              r.objectKey,
              600,
              r.objectKey.slice(r.objectKey.lastIndexOf("/") + 1),
            )
          : null,
      manifestUrl:
        r.status === "ready" && r.manifestKey
          ? await store.presignGet(r.manifestKey, 600, "manifest.json")
          : null,
      deliveries: data.deliveries
        .filter((d) => (d.d.payload as { exportId?: string }).exportId === r.id)
        .map((d) => ({
          track: d.track,
          status: d.d.status,
          at: d.d.createdAt.toISOString(),
          code: d.d.lastStatusCode,
        })),
    });
  }
  return {
    items,
    canEdit: data.access.canEdit,
    tracks: data.endpoints.map((e) => ({ track: e.track, url: e.url })),
    canManageTracks: principal.orgRole === "org_admin",
  };
}

export async function startExport(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  queuePrefix: string,
  tracks: Track[],
): Promise<{ exportId: string }> {
  const exportId = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can export.");
    const busy = await tx
      .select({ id: tables.exportJob.id })
      .from(tables.exportJob)
      .where(
        and(
          eq(tables.exportJob.projectId, projectId),
          inArray(tables.exportJob.status, ["queued", "building"]),
        ),
      )
      .limit(1);
    if (busy[0]) throw new HttpError(409, "An export is already being built.");
    const id = uuidv7();
    await tx.insert(tables.exportJob).values({
      id,
      tenantId: principal.tenantId,
      projectId,
      status: "queued",
      statusNote: "Starting…",
      requestedBy: principal.memberId,
    });
    return id;
  });
  await temporal.workflow.start("exportWorkflow", {
    taskQueue: taskQueue(queuePrefix, "workflows"),
    workflowId: exportWorkflowId(exportId),
    args: [{ tenantId: principal.tenantId, projectId, exportId, queuePrefix, tracks }],
    workflowIdReusePolicy: "REJECT_DUPLICATE",
  });
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
  return { exportId };
}

export async function sendToTrack(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  exportId: string,
  queuePrefix: string,
  track: Track,
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can send exports.");
    const row = (
      await tx
        .select()
        .from(tables.exportJob)
        .where(and(eq(tables.exportJob.id, exportId), eq(tables.exportJob.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new HttpError(404, "That export does not exist.");
    if (row.status !== "ready") throw new HttpError(409, "The export is not ready yet.");
    const ep = await tx
      .select({ id: tables.webhookEndpoint.id })
      .from(tables.webhookEndpoint)
      .where(and(eq(tables.webhookEndpoint.track, track), eq(tables.webhookEndpoint.active, true)))
      .limit(1);
    if (!ep[0]) throw new HttpError(409, `Add the ${track} track's webhook address first.`);
  });
  await temporal.workflow.start("sendToTrackWorkflow", {
    taskQueue: taskQueue(queuePrefix, "workflows"),
    workflowId: `send-${exportId}-${track}-${uuidv7()}`,
    args: [{ tenantId: principal.tenantId, projectId, exportId, queuePrefix, track }],
  });
}

/** Webhook addresses are organisation-wide, so only organisation admins change them. */
export async function setTrackEndpoint(
  db: Database,
  principal: Principal,
  track: Track,
  url: string | null,
): Promise<void> {
  if (principal.orgRole !== "org_admin")
    throw new HttpError(403, "Only organisation admins can change track webhooks.");
  await withTenant(db, principal.tenantId, async (tx) => {
    await tx
      .update(tables.webhookEndpoint)
      .set({ active: false })
      .where(and(eq(tables.webhookEndpoint.track, track), eq(tables.webhookEndpoint.active, true)));
    if (url)
      await tx.insert(tables.webhookEndpoint).values({
        tenantId: principal.tenantId,
        track,
        url,
        // The signing secret lives in the worker environment, never in the database.
        secretRef: "env:TRACK_WEBHOOK_SECRET",
      });
  });
}

// --- Cost dashboard -----------------------------------------------------------------------------

export interface CostReport {
  totalUsd: number;
  byStage: { stage: string; usd: number; calls: number }[];
  approvedKeyframes: number;
  perApprovedKeyframeUsd: number | null;
  panelsFirstTimeRate: number | null;
  keyframesFirstTimeRate: number | null;
  retries: number;
  commentsResolved: number;
  perShot: {
    shotId: string;
    storyboardUsd: number;
    keyframeUsd: number;
    sharedUsd: number;
    retries: number;
    totalUsd: number;
  }[];
}

const stageOf = (step: string, tag: string): string =>
  step.startsWith("keyframe")
    ? "Keyframes"
    : step.startsWith("panel") || step.startsWith("storyboard")
      ? "Storyboards"
      : tag.startsWith("LIBRARY") || tag === "STYLE" || step.startsWith("library")
        ? "Library"
        : "Plan and other";

export async function getCostReport(
  db: Database,
  principal: Principal,
  projectId: string,
): Promise<CostReport> {
  return withTenant(db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const usage = await tx
      .select()
      .from(tables.usageLog)
      .where(eq(tables.usageLog.projectId, projectId));
    const bibleRows = await readBible(tx, projectId);
    const shots = await tx
      .select({ s: tables.shot, version: tables.panelVersion.version })
      .from(tables.shot)
      .leftJoin(tables.panelVersion, eq(tables.panelVersion.id, tables.shot.currentPanelVersionId))
      .where(eq(tables.shot.projectId, projectId))
      .orderBy(asc(tables.shot.ordinal));
    const kfRows = await tx.execute<{ status: string; attempt: number }>(sql`
      select distinct on (k.shot_id, k.slot) k.status, k.attempt
      from keyframe k join keyframe_run r on r.id = k.run_id
      where r.project_id = ${projectId} and k.image_key is not null
      order by k.shot_id, k.slot, k.created_at desc`);
    const resolved = await tx
      .select({ n: sql<string>`count(*)` })
      .from(tables.commentThread)
      .where(
        and(
          eq(tables.commentThread.projectId, projectId),
          eq(tables.commentThread.status, "resolved"),
        ),
      );

    const totalMicros = usage.reduce((n, u) => n + u.costMicros, 0);
    const stages = new Map<string, { usd: number; calls: number }>();
    for (const u of usage) {
      const k = stageOf(u.step, u.shotId);
      const s = stages.get(k) ?? { usd: 0, calls: 0 };
      s.usd += u.costMicros / 1_000_000;
      s.calls++;
      stages.set(k, s);
    }
    const kfs = kfRows.rows as { status: string; attempt: number }[];
    const approved = kfs.filter((k) => k.status === "approved").length;
    const withPanel = shots.filter((x) => x.version !== null);
    const info: ShotInfo[] = shots.map(({ s }) => {
      const spec = bibleRows.get(`shots/${s.code}`)?.json as
        { faces?: Record<string, string>; timeOfDay?: string } | undefined;
      return {
        code: s.code,
        cast: s.castSlugs,
        location: s.locationSlug,
        faces: spec?.faces ?? {},
        timeOfDay: spec?.timeOfDay ?? "",
      };
    });
    const per = costPerShot(
      usage.map((u) => ({
        time: u.time,
        shotId: u.shotId,
        step: u.step,
        model: u.model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        images: u.images,
        gpuSeconds: u.gpuSeconds,
        costMicros: u.costMicros,
        attempt: u.attempt,
        cacheHit: u.cacheHit,
        lane: u.lane,
      })),
      info,
    );
    const round = (micros: number) => Math.round(micros / 100) / 10_000;
    return {
      totalUsd: round(totalMicros),
      byStage: [...stages].map(([stage, v]) => ({
        stage,
        usd: Math.round(v.usd * 10_000) / 10_000,
        calls: v.calls,
      })),
      approvedKeyframes: approved,
      perApprovedKeyframeUsd: approved
        ? Math.round((totalMicros / approved / 1_000_000) * 1000) / 1000
        : null,
      panelsFirstTimeRate: withPanel.length
        ? Math.round((withPanel.filter((x) => x.version === 1).length / withPanel.length) * 100) /
          100
        : null,
      keyframesFirstTimeRate: kfs.length
        ? Math.round((kfs.filter((k) => k.attempt === 1).length / kfs.length) * 100) / 100
        : null,
      retries: usage.filter((u) => u.attempt > 1).length,
      commentsResolved: Number(resolved[0]?.n ?? 0),
      perShot: per.map((c) => ({
        shotId: c.shotId,
        storyboardUsd: round(c.storyboardMicros),
        keyframeUsd: round(c.keyframeMicros),
        sharedUsd: round(c.sharedMicros),
        retries: c.retries,
        totalUsd: round(c.totalMicros),
      })),
    };
  });
}
