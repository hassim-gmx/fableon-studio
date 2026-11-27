import { type Database, tables, withTenant } from "@storyforge/db";
import { MAX_PLANNER_BYTES, type PlannerUpload } from "@storyforge/shared";
import { type ObjectStore, publishProjectEvent, type Redis, sha256 } from "@storyforge/server-kit";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { audit } from "./audit";
import { getAccess } from "./projects";

/**
 * Planner upload: the browser PUTs the PDF straight to object storage with a short-lived
 * presigned URL (the API never streams file bodies), then confirms. Only keys this API issued can
 * be confirmed: each issued key is recorded in Redis with its project and expected size.
 */
const UPLOAD_TTL_SECONDS = 15 * 60;
const pendingKey = (key: string) => `sf:upload:planner:${key}`;
const pending = z.object({
  tenantId: z.uuid(),
  projectId: z.uuid(),
  fileName: z.string(),
  bytes: z.number().int(),
  memberId: z.uuid(),
});

export async function issuePlannerUpload(
  store: ObjectStore,
  redis: Redis,
  principal: Principal,
  projectId: string,
  key: string,
  file: { fileName: string; bytes: number },
): Promise<PlannerUpload> {
  const record = {
    tenantId: principal.tenantId,
    projectId,
    fileName: file.fileName,
    bytes: file.bytes,
    memberId: principal.memberId,
  };
  await redis.set(pendingKey(key), JSON.stringify(record), "EX", UPLOAD_TTL_SECONDS * 4);
  const url = await store.presignPut(key, "application/pdf", UPLOAD_TTL_SECONDS);
  return {
    key,
    url,
    method: "PUT",
    headers: { "Content-Type": "application/pdf" },
    expiresAt: new Date(Date.now() + UPLOAD_TTL_SECONDS * 1000).toISOString(),
  };
}

export async function confirmPlannerUpload(
  db: Database,
  store: ObjectStore,
  redis: Redis,
  principal: Principal,
  projectId: string,
  key: string,
  traceId: string,
): Promise<{ version: number }> {
  const raw = await redis.get(pendingKey(key));
  const rec = raw ? pending.safeParse(JSON.parse(raw)) : null;
  if (
    !rec?.success ||
    rec.data.tenantId !== principal.tenantId ||
    rec.data.projectId !== projectId
  ) {
    throw new HttpError(
      404,
      "That upload has expired or does not belong to this project. Upload the planner again.",
    );
  }

  const access = await withTenant(db, principal.tenantId, (tx) =>
    getAccess(tx, principal, projectId),
  );
  if (!access.canEdit) throw new HttpError(403, "Only owners and editors can upload the planner.");

  const bytes = await store.get(key);
  if (!bytes)
    throw new HttpError(409, "The file has not finished uploading yet. Try again in a moment.");
  const problem =
    bytes.length > MAX_PLANNER_BYTES
      ? "The planner PDF can be up to 20 MB."
      : bytes.subarray(0, 5).toString("latin1") !== "%PDF-"
        ? "That file is not a PDF. Export the Shot Planner as PDF and try again."
        : !bytes
              .subarray(Math.max(0, bytes.length - 2048))
              .toString("latin1")
              .includes("%%EOF")
          ? "That PDF looks incomplete. Upload it again."
          : null;
  if (problem) {
    await store.delete(key);
    await redis.del(pendingKey(key));
    throw new HttpError(422, problem);
  }

  const digest = sha256(bytes);
  const version = await withTenant(db, principal.tenantId, async (tx) => {
    // Serialise versions per project so two confirms cannot both take the same number.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${projectId}, 0))`);
    const latest = await tx
      .select({ version: tables.plan.version, sha: tables.plan.sourceSha256 })
      .from(tables.plan)
      .where(eq(tables.plan.projectId, projectId))
      .orderBy(sql`${tables.plan.version} desc`)
      .limit(1);
    const prev = latest[0];
    if (prev?.sha === digest) return prev.version;
    const next = (prev?.version ?? 0) + 1;
    await tx.insert(tables.plan).values({
      tenantId: principal.tenantId,
      projectId,
      version: next,
      sourceObjectKey: key,
      sourceSha256: digest,
      sourceBytes: bytes.length,
      status: "uploaded",
      validationJson: { upload: { fileName: rec.data.fileName, declaredBytes: rec.data.bytes } },
    });
    await tx
      .update(tables.project)
      .set({ updatedAt: new Date() })
      .where(eq(tables.project.id, projectId));
    await audit(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "planner.uploaded",
      entityType: "plan",
      entityId: projectId,
      projectId,
      projectName: access.name,
      detail: { version: next, bytes: bytes.length },
      traceId,
    });
    return next;
  });

  await redis.del(pendingKey(key));
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
  return { version };
}
