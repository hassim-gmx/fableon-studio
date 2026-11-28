import { type Database, tables, type Tx, withTenant } from "@storyforge/db";
import { type Redis, publishProjectEvent } from "@storyforge/server-kit";
import { notifyWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { getAccess } from "./projects";

/**
 * Comments and mentions (KICKOFF Phase 5). A thread sits on one target (a panel, a library asset,
 * a board, later keyframes and the animatic), optionally anchored to an area or a pin, and is a
 * plain comment or a change request. Notifications are written in the same transaction as the
 * comment (an outbox), then delivered by the notify workflow (email, Slack), so a comment never
 * loses its notifications and a retry never sends one twice.
 */

export type TargetType = "asset" | "panel" | "board" | "keyframe" | "shot" | "animatic";

export interface Anchor {
  /** Area in percent of the image; a pin is an area with w = h = 0. */
  area: { x: number; y: number; w: number; h: number } | null;
  /** Seconds into the animatic, for timeline comments. */
  atSeconds: number | null;
}

export interface CommentView {
  id: string;
  author: { id: string; name: string };
  body: string;
  mentions: string[];
  createdAt: string;
}

export interface ThreadView {
  id: string;
  targetType: TargetType;
  targetId: string;
  targetVersionId: string | null;
  /** Short label of the target for lists ("S03_SH02", "Ben"). */
  targetLabel: string;
  kind: "comment" | "change";
  status: "open" | "resolved";
  area: Anchor["area"];
  atSeconds: number | null;
  createdBy: { id: string; name: string };
  createdAt: string;
  resolvedAt: string | null;
  /** In-app path that opens this thread on its target. */
  link: string;
  comments: CommentView[];
}

const MAX_MENTIONS = 20;

/** In-app path that opens a thread where it lives. */
export function threadLink(
  projectId: string,
  t: { targetType: string; targetId: string; id: string },
): string {
  const q = `thread=${t.id}`;
  switch (t.targetType) {
    case "panel":
      return `/projects/${projectId}/boards?shot=${t.targetId}&${q}`;
    case "board":
      return `/projects/${projectId}/boards?scene=${t.targetId}&${q}`;
    case "asset":
      return `/projects/${projectId}/library?asset=${t.targetId}&${q}`;
    case "keyframe":
      return `/projects/${projectId}/keyframes?shot=${t.targetId}&${q}`;
    case "animatic":
      return `/projects/${projectId}/animatic?${q}`;
    default:
      return `/projects/${projectId}?${q}`;
  }
}

/** The target must exist in this project; returns a readable label for lists and emails. */
async function targetLabel(
  tx: Tx,
  projectId: string,
  type: TargetType,
  id: string,
): Promise<string> {
  const uuid = /^[0-9a-f-]{36}$/i.test(id);
  if (type === "panel" || type === "shot" || type === "keyframe") {
    const r = uuid
      ? await tx
          .select({ code: tables.shot.code })
          .from(tables.shot)
          .where(and(eq(tables.shot.id, id), eq(tables.shot.projectId, projectId)))
          .limit(1)
      : [];
    if (!r[0]) throw new HttpError(404, "That shot does not exist in this project.");
    return r[0].code;
  }
  if (type === "board") {
    const r = uuid
      ? await tx
          .select({ code: tables.scene.code })
          .from(tables.scene)
          .where(and(eq(tables.scene.id, id), eq(tables.scene.projectId, projectId)))
          .limit(1)
      : [];
    if (!r[0]) throw new HttpError(404, "That scene does not exist in this project.");
    return `${r[0].code} board`;
  }
  if (type === "asset") {
    const r = uuid
      ? await tx
          .select({ name: tables.asset.name })
          .from(tables.asset)
          .where(and(eq(tables.asset.id, id), eq(tables.asset.projectId, projectId)))
          .limit(1)
      : [];
    if (!r[0]) throw new HttpError(404, "That reference does not exist in this project.");
    return r[0].name;
  }
  return "Animatic";
}

async function labels(
  tx: Tx,
  projectId: string,
  threads: { targetType: string; targetId: string }[],
) {
  const ids = (types: string[]) =>
    [...new Set(threads.filter((t) => types.includes(t.targetType)).map((t) => t.targetId))].filter(
      (x) => /^[0-9a-f-]{36}$/i.test(x),
    );
  const shots = ids(["panel", "shot", "keyframe"]);
  const scenes = ids(["board"]);
  const assets = ids(["asset"]);
  const out = new Map<string, string>();
  if (shots.length)
    for (const r of await tx
      .select({ id: tables.shot.id, code: tables.shot.code })
      .from(tables.shot)
      .where(and(eq(tables.shot.projectId, projectId), inArray(tables.shot.id, shots))))
      out.set(r.id, r.code);
  if (scenes.length)
    for (const r of await tx
      .select({ id: tables.scene.id, code: tables.scene.code })
      .from(tables.scene)
      .where(and(eq(tables.scene.projectId, projectId), inArray(tables.scene.id, scenes))))
      out.set(r.id, `${r.code} board`);
  if (assets.length)
    for (const r of await tx
      .select({ id: tables.asset.id, name: tables.asset.name })
      .from(tables.asset)
      .where(and(eq(tables.asset.projectId, projectId), inArray(tables.asset.id, assets))))
      out.set(r.id, r.name);
  return out;
}

export async function listThreads(
  db: Database,
  principal: Principal,
  projectId: string,
  filter: {
    targetType?: TargetType | undefined;
    targetId?: string | undefined;
    status?: "open" | "resolved" | "all" | undefined;
    mine?: boolean | undefined;
    mentions?: boolean | undefined;
    limit?: number | undefined;
  },
): Promise<{ items: ThreadView[] }> {
  return withTenant(db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const conds = [eq(tables.commentThread.projectId, projectId)];
    if (filter.targetType) conds.push(eq(tables.commentThread.targetType, filter.targetType));
    if (filter.targetId) conds.push(eq(tables.commentThread.targetId, filter.targetId));
    if (filter.status && filter.status !== "all")
      conds.push(eq(tables.commentThread.status, filter.status));
    if (filter.mine) conds.push(eq(tables.commentThread.createdBy, principal.memberId));
    if (filter.mentions)
      conds.push(
        sql`exists (select 1 from comment c where c.thread_id = ${tables.commentThread.id} and ${principal.memberId}::uuid = any(c.mentions))`,
      );
    const threads = await tx
      .select()
      .from(tables.commentThread)
      .where(and(...conds))
      .orderBy(desc(tables.commentThread.updatedAt))
      .limit(filter.limit ?? 100);
    if (threads.length === 0) return { items: [] };
    const comments = await tx
      .select()
      .from(tables.comment)
      .where(
        inArray(
          tables.comment.threadId,
          threads.map((t) => t.id),
        ),
      )
      .orderBy(asc(tables.comment.createdAt));
    const memberIds = [
      ...new Set([...threads.map((t) => t.createdBy), ...comments.map((c) => c.authorMemberId)]),
    ];
    const members = new Map(
      (
        await tx
          .select({ id: tables.member.id, name: tables.member.displayName })
          .from(tables.member)
          .where(inArray(tables.member.id, memberIds))
      ).map((m) => [m.id, m.name]),
    );
    const names = await labels(tx, projectId, threads);
    const who = (id: string) => ({ id, name: members.get(id) ?? "Someone" });
    return {
      items: threads.map((t) => ({
        id: t.id,
        targetType: t.targetType,
        targetId: t.targetId,
        targetVersionId: t.targetVersionId,
        targetLabel:
          names.get(t.targetId) ?? (t.targetType === "animatic" ? "Animatic" : t.targetType),
        kind: t.kind,
        status: t.status,
        area: (t.areaJson as Anchor["area"]) ?? null,
        atSeconds: t.atSeconds,
        createdBy: who(t.createdBy),
        createdAt: t.createdAt.toISOString(),
        resolvedAt: t.resolvedAt?.toISOString() ?? null,
        link: threadLink(projectId, t),
        comments: comments
          .filter((c) => c.threadId === t.id)
          .map((c) => ({
            id: c.id,
            author: who(c.authorMemberId),
            body: c.body,
            mentions: c.mentions,
            createdAt: c.createdAt.toISOString(),
          })),
      })),
    };
  });
}

/** Mentions must be members of this organisation (RLS scopes the lookup to the tenant). */
async function validMentions(tx: Tx, ids: string[], author: string): Promise<string[]> {
  const unique = [...new Set(ids)].filter((id) => id !== author).slice(0, MAX_MENTIONS);
  if (unique.length === 0) return [];
  const rows = await tx
    .select({ id: tables.member.id })
    .from(tables.member)
    .where(inArray(tables.member.id, unique));
  return rows.map((r) => r.id);
}

type NotifyEvent = "mention" | "reply" | "change_request";

/** Email for mentions and change requests by default; replies stay in-app unless chosen. */
const DEFAULT_EMAIL: Record<NotifyEvent, boolean> = {
  mention: true,
  change_request: true,
  reply: false,
};

/** Write one notification per recipient in the comment's transaction (the outbox). */
async function queueNotifications(
  tx: Tx,
  principal: Principal,
  recipients: Map<string, NotifyEvent>,
  payload: Record<string, unknown>,
): Promise<{ id: string; memberId: string }[]> {
  if (recipients.size === 0) return [];
  const ids = [...recipients.keys()];
  const prefs = await tx
    .select()
    .from(tables.notificationPreference)
    .where(inArray(tables.notificationPreference.memberId, ids));
  const rows = ids.map((memberId) => {
    const event = recipients.get(memberId) ?? "mention";
    const p = prefs.find((x) => x.memberId === memberId && x.event === event);
    const channels = [
      ...((p?.inApp ?? true) ? ["in_app"] : []),
      ...((p?.email ?? DEFAULT_EMAIL[event]) ? ["email"] : []),
      ...((p?.slack ?? false) ? ["slack"] : []),
    ];
    return {
      tenantId: principal.tenantId,
      memberId,
      event,
      payload: { ...payload, event },
      channels,
    };
  });
  const inserted = await tx
    .insert(tables.notification)
    .values(rows)
    .returning({ id: tables.notification.id, memberId: tables.notification.memberId });
  return inserted;
}

export interface CommentDeps {
  db: Database;
  redis: Redis;
  temporal: () => Promise<TemporalClient>;
  queuePrefix: string;
  /** Absolute base of the web app, for links in emails. */
  webAppUrl: string;
  log?: (err: unknown) => void;
}

/** Hand the outbox rows to the notify workflow; the rows stay if this fails (see PROGRESS). */
async function deliver(
  deps: CommentDeps,
  principal: Principal,
  commentId: string,
  notified: { id: string }[],
) {
  const ids = notified.map((n) => n.id);
  if (ids.length === 0) return;
  try {
    const client = await deps.temporal();
    await client.workflow.start("notifyWorkflow", {
      taskQueue: taskQueue(deps.queuePrefix, "workflows"),
      workflowId: notifyWorkflowId(commentId),
      args: [{ tenantId: principal.tenantId, notificationIds: ids, queuePrefix: deps.queuePrefix }],
      workflowIdReusePolicy: "REJECT_DUPLICATE",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowExecutionAlreadyStartedError") return;
    deps.log?.(err);
  }
}

async function publish(
  deps: CommentDeps,
  projectId: string,
  threadId: string,
  commentId: string,
  notified: { id: string; memberId: string }[],
) {
  const at = new Date().toISOString();
  await publishProjectEvent(deps.redis, {
    type: "comment.created",
    projectId,
    at,
    threadId,
    commentId,
  });
  for (const n of notified)
    await publishProjectEvent(deps.redis, {
      type: "notification.created",
      projectId,
      at,
      notificationId: n.id,
      userId: n.memberId,
    });
}

function snippet(body: string): string {
  const one = body.replace(/\s+/g, " ").trim();
  return one.length > 180 ? `${one.slice(0, 177)}…` : one;
}

export async function createThread(
  deps: CommentDeps,
  principal: Principal,
  projectId: string,
  input: {
    targetType: TargetType;
    targetId: string;
    targetVersionId: string | null;
    area: Anchor["area"];
    atSeconds: number | null;
    kind: "comment" | "change";
    body: string;
    mentions: string[];
  },
): Promise<{ threadId: string; commentId: string }> {
  const r = await withTenant(deps.db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const label = await targetLabel(tx, projectId, input.targetType, input.targetId);
    const project = (
      await tx
        .select({ name: tables.project.name })
        .from(tables.project)
        .where(eq(tables.project.id, projectId))
        .limit(1)
    )[0];
    const author = (
      await tx
        .select({ name: tables.member.displayName })
        .from(tables.member)
        .where(eq(tables.member.id, principal.memberId))
        .limit(1)
    )[0];
    const mentions = await validMentions(tx, input.mentions, principal.memberId);
    const thread = (
      await tx
        .insert(tables.commentThread)
        .values({
          tenantId: principal.tenantId,
          projectId,
          targetType: input.targetType,
          targetId: input.targetId,
          targetVersionId: input.targetVersionId,
          areaJson: input.area,
          atSeconds: input.atSeconds,
          kind: input.kind,
          createdBy: principal.memberId,
        })
        .returning({ id: tables.commentThread.id })
    )[0];
    if (!thread) throw new Error("Thread insert returned nothing");
    const comment = (
      await tx
        .insert(tables.comment)
        .values({
          tenantId: principal.tenantId,
          threadId: thread.id,
          authorMemberId: principal.memberId,
          body: input.body,
          mentions,
        })
        .returning({ id: tables.comment.id })
    )[0];
    if (!comment) throw new Error("Comment insert returned nothing");
    const link = threadLink(projectId, { ...input, id: thread.id });
    const recipients = new Map<string, NotifyEvent>(
      mentions.map((m) => [m, input.kind === "change" ? "change_request" : "mention"]),
    );
    const ids = await queueNotifications(tx, principal, recipients, {
      projectId,
      projectName: project?.name ?? "",
      threadId: thread.id,
      commentId: comment.id,
      actorName: author?.name ?? "Someone",
      target: label,
      area: input.area,
      title: `${author?.name ?? "Someone"} ${input.kind === "change" ? "requested a change on" : "mentioned you on"} ${label}`,
      body: snippet(input.body),
      link,
      url: `${deps.webAppUrl.replace(/\/$/, "")}${link}`,
    });
    return { threadId: thread.id, commentId: comment.id, notified: ids };
  });
  await deliver(deps, principal, r.commentId, r.notified);
  await publish(deps, projectId, r.threadId, r.commentId, r.notified);
  return { threadId: r.threadId, commentId: r.commentId };
}

export async function replyToThread(
  deps: CommentDeps,
  principal: Principal,
  projectId: string,
  threadId: string,
  input: { body: string; mentions: string[] },
): Promise<{ commentId: string }> {
  const r = await withTenant(deps.db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const t = (
      await tx
        .select()
        .from(tables.commentThread)
        .where(
          and(eq(tables.commentThread.id, threadId), eq(tables.commentThread.projectId, projectId)),
        )
        .limit(1)
    )[0];
    if (!t) throw new HttpError(404, "That thread does not exist.");
    const label = await targetLabel(tx, projectId, t.targetType, t.targetId);
    const project = (
      await tx
        .select({ name: tables.project.name })
        .from(tables.project)
        .where(eq(tables.project.id, projectId))
        .limit(1)
    )[0];
    const author = (
      await tx
        .select({ name: tables.member.displayName })
        .from(tables.member)
        .where(eq(tables.member.id, principal.memberId))
        .limit(1)
    )[0];
    const mentions = await validMentions(tx, input.mentions, principal.memberId);
    const comment = (
      await tx
        .insert(tables.comment)
        .values({
          tenantId: principal.tenantId,
          threadId,
          authorMemberId: principal.memberId,
          body: input.body,
          mentions,
        })
        .returning({ id: tables.comment.id })
    )[0];
    if (!comment) throw new Error("Comment insert returned nothing");
    // A reply reopens a resolved thread, like most review tools.
    await tx
      .update(tables.commentThread)
      .set({ updatedAt: new Date(), status: "open", resolvedAt: null, resolvedBy: null })
      .where(eq(tables.commentThread.id, threadId));
    // Everyone already in the thread hears about the reply; mentions win over replies.
    const earlier = await tx
      .selectDistinct({ id: tables.comment.authorMemberId })
      .from(tables.comment)
      .where(eq(tables.comment.threadId, threadId));
    const recipients = new Map<string, NotifyEvent>();
    for (const p of [t.createdBy, ...earlier.map((e) => e.id)])
      if (p !== principal.memberId) recipients.set(p, "reply");
    for (const m of mentions) recipients.set(m, "mention");
    const link = threadLink(projectId, t);
    const ids = await queueNotifications(tx, principal, recipients, {
      projectId,
      projectName: project?.name ?? "",
      threadId,
      commentId: comment.id,
      actorName: author?.name ?? "Someone",
      target: label,
      area: t.areaJson,
      title: `${author?.name ?? "Someone"} replied on ${label}`,
      body: snippet(input.body),
      link,
      url: `${deps.webAppUrl.replace(/\/$/, "")}${link}`,
    });
    return { commentId: comment.id, notified: ids };
  });
  await deliver(deps, principal, r.commentId, r.notified);
  await publish(deps, projectId, threadId, r.commentId, r.notified);
  return { commentId: r.commentId };
}

export async function setThreadStatus(
  deps: CommentDeps,
  principal: Principal,
  projectId: string,
  threadId: string,
  status: "open" | "resolved",
): Promise<void> {
  await withTenant(deps.db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const res = await tx
      .update(tables.commentThread)
      .set(
        status === "resolved"
          ? { status, resolvedAt: new Date(), resolvedBy: principal.memberId }
          : { status, resolvedAt: null, resolvedBy: null },
      )
      .where(
        and(eq(tables.commentThread.id, threadId), eq(tables.commentThread.projectId, projectId)),
      )
      .returning({ id: tables.commentThread.id });
    if (!res[0]) throw new HttpError(404, "That thread does not exist.");
  });
  await publishProjectEvent(deps.redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

// --- Notifications (the bell) -------------------------------------------------------------------

export interface NotificationView {
  id: string;
  event: string;
  title: string;
  body: string;
  link: string;
  projectName: string;
  actorName: string;
  read: boolean;
  createdAt: string;
}

export async function listNotifications(
  db: Database,
  principal: Principal,
  limit: number,
): Promise<{ items: NotificationView[]; unread: number }> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const mine = and(
      eq(tables.notification.memberId, principal.memberId),
      sql`'in_app' = any(${tables.notification.channels})`,
    );
    const rows = await tx
      .select()
      .from(tables.notification)
      .where(mine)
      .orderBy(desc(tables.notification.createdAt))
      .limit(limit);
    const unread = await tx
      .select({ n: sql<string>`count(*)` })
      .from(tables.notification)
      .where(and(mine, isNull(tables.notification.readAt)));
    return {
      unread: Number(unread[0]?.n ?? 0),
      items: rows.map((r) => {
        const p = r.payload as Record<string, unknown>;
        const s = (k: string) => (typeof p[k] === "string" ? p[k] : "");
        return {
          id: r.id,
          event: r.event,
          title: s("title"),
          body: s("body"),
          link: s("link"),
          projectName: s("projectName"),
          actorName: s("actorName"),
          read: r.readAt !== null,
          createdAt: r.createdAt.toISOString(),
        };
      }),
    };
  });
}

export async function markNotificationsRead(
  db: Database,
  principal: Principal,
  ids: string[] | "all",
): Promise<void> {
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.notification)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(tables.notification.memberId, principal.memberId),
          isNull(tables.notification.readAt),
          ...(ids === "all" ? [] : [inArray(tables.notification.id, ids)]),
        ),
      ),
  );
}
