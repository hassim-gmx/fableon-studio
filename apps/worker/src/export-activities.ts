import { APP_NAME } from "@storyforge/shared";
import { createHash, createHmac } from "node:crypto";
import type { ShotFile } from "@storyforge/bible";
import { reviewNotesPdf, ZipWriter } from "@storyforge/compose";
import {
  costPerShot,
  costPerShotCsv,
  type ShotInfo,
  type UsageRow,
  usageLogCsv,
} from "@storyforge/compose/report";
import { sceneSrt } from "@storyforge/compose/text";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import type { ExportActivities, ExportRef } from "@storyforge/workflows";
import { ApplicationFailure, Context } from "@temporalio/activity";
import { and, asc, desc, eq, inArray } from "drizzle-orm";

export interface ExportDeps {
  db: Database;
  redis: Redis;
  store: ObjectStore;
  webAppUrl: string;
  webhookSecret?: string | undefined;
  fetch?: typeof fetch;
}

/** Library folders in the brief's layout (characters and locations), plus the bonus kinds. */
const LIBRARY_DIR: Record<string, string> = {
  character: "characters",
  extra: "characters",
  location: "locations",
  environment: "environments",
  expression_sheet: "expressions",
  prop: "props",
  style: "style",
};

const ext = (key: string) => (/\.jpe?g$/i.test(key) ? "jpg" : "png");
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "project";

const heartbeat = (detail: string) => {
  try {
    Context.current().heartbeat(detail);
  } catch {
    // Outside an activity (tests): nothing to report to.
  }
};

export function createExportActivities(deps: ExportDeps): ExportActivities {
  const { db, redis, store } = deps;
  const http = deps.fetch ?? fetch;

  async function exportRow(ref: ExportRef) {
    const row = (
      await withTenant(db, ref.tenantId, (tx) =>
        tx.select().from(tables.exportJob).where(eq(tables.exportJob.id, ref.exportId)).limit(1),
      )
    )[0];
    if (!row) throw ApplicationFailure.nonRetryable("Export not found", "InvalidOutputError");
    return row;
  }

  async function changed(projectId: string) {
    await publishProjectEvent(redis, {
      type: "project.updated",
      projectId,
      at: new Date().toISOString(),
    });
  }

  /** Everything the ZIP and the manifest are made from, read once inside the tenant. */
  async function gather(ref: ExportRef) {
    return withTenant(db, ref.tenantId, async (tx) => {
      const project = (
        await tx.select().from(tables.project).where(eq(tables.project.id, ref.projectId)).limit(1)
      )[0];
      const bibleRows = await readBible(tx, ref.projectId);
      const bible = new Map([...bibleRows].map(([p, f]) => [p, f.json]));
      const scenes = await tx
        .select()
        .from(tables.scene)
        .where(eq(tables.scene.projectId, ref.projectId))
        .orderBy(asc(tables.scene.ordinal));
      const shots = await tx
        .select({ s: tables.shot, review: tables.review, panelStatus: tables.panelVersion.status })
        .from(tables.shot)
        .leftJoin(
          tables.panelVersion,
          eq(tables.panelVersion.id, tables.shot.currentPanelVersionId),
        )
        .leftJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
        .where(eq(tables.shot.projectId, ref.projectId))
        .orderBy(asc(tables.shot.ordinal));
      const assets = await tx
        .select({ a: tables.asset, key: tables.assetVersion.imageKey })
        .from(tables.asset)
        .innerJoin(tables.assetVersion, eq(tables.assetVersion.id, tables.asset.lockedVersionId))
        .where(eq(tables.asset.projectId, ref.projectId))
        .orderBy(asc(tables.asset.kind), asc(tables.asset.slug));
      const boards = scenes.length
        ? await tx
            .selectDistinctOn([tables.boardVersion.sceneId])
            .from(tables.boardVersion)
            .where(
              inArray(
                tables.boardVersion.sceneId,
                scenes.map((s) => s.id),
              ),
            )
            .orderBy(tables.boardVersion.sceneId, desc(tables.boardVersion.version))
        : [];
      const keyframes = await tx
        .select({ k: tables.keyframe, r: tables.review })
        .from(tables.keyframe)
        .innerJoin(tables.keyframeRun, eq(tables.keyframeRun.id, tables.keyframe.runId))
        .leftJoin(tables.review, eq(tables.review.id, tables.keyframe.reviewId))
        .where(eq(tables.keyframeRun.projectId, ref.projectId))
        .orderBy(desc(tables.keyframe.createdAt));
      const threads = await tx
        .select()
        .from(tables.commentThread)
        .where(eq(tables.commentThread.projectId, ref.projectId))
        .orderBy(asc(tables.commentThread.createdAt));
      const comments = threads.length
        ? await tx
            .select({ c: tables.comment, author: tables.member.displayName })
            .from(tables.comment)
            .innerJoin(tables.member, eq(tables.member.id, tables.comment.authorMemberId))
            .where(
              inArray(
                tables.comment.threadId,
                threads.map((t) => t.id),
              ),
            )
            .orderBy(asc(tables.comment.createdAt))
        : [];
      const usage = await tx
        .select()
        .from(tables.usageLog)
        .where(eq(tables.usageLog.projectId, ref.projectId))
        .orderBy(asc(tables.usageLog.time));
      return { project, bible, scenes, shots, assets, boards, keyframes, threads, comments, usage };
    });
  }

  type Data = Awaited<ReturnType<typeof gather>>;

  /** Current keyframe per shot and slot: the newest approved version, else the newest one. */
  function currentKeyframes(d: Data) {
    const out = new Map<string, Data["keyframes"][number]>();
    // Rows come newest first: keep the newest, but let an approved version win over it.
    for (const row of d.keyframes) {
      if (!row.k.imageKey) continue;
      const key = `${row.k.shotId}:${row.k.slot}`;
      const have = out.get(key);
      if (!have || (have.k.status !== "approved" && row.k.status === "approved")) out.set(key, row);
    }
    return out;
  }

  return {
    async exportBuild(ref) {
      await exportRow(ref);
      await withTenant(db, ref.tenantId, (tx) =>
        tx
          .update(tables.exportJob)
          .set({ status: "building", statusNote: "Collecting files…" })
          .where(eq(tables.exportJob.id, ref.exportId)),
      );
      await changed(ref.projectId);
      const d = await gather(ref);
      if (!d.project)
        throw ApplicationFailure.nonRetryable("Project not found", "InvalidOutputError");
      const film = d.bible.get("film") as { title?: string; runtimeSeconds?: number } | undefined;
      const title = film?.title ?? d.project.name;
      const base = `tenants/${ref.tenantId}/exports/${ref.exportId}`;
      const zipKey = `${base}/${slugify(title)}-fableon.zip`;
      const upload = await store.multipart(zipKey, "application/zip");
      const hash = createHash("sha256");
      const zip = new ZipWriter(async (chunk) => {
        hash.update(chunk);
        await upload.write(chunk);
      });
      const files: string[] = [];
      const leftOut: string[] = [];
      const add = async (path: string, data: Buffer) => {
        await zip.add(path, data);
        files.push(path);
        heartbeat(path);
      };

      try {
        // library/: one reference per character and location (brief), plus the bonus kinds.
        const library: Record<string, { id: string; name: string; file: string }[]> = {};
        for (const { a, key } of d.assets) {
          if (!key) continue;
          const dir = LIBRARY_DIR[a.kind] ?? "other";
          const bytes = await store.get(key);
          if (!bytes) {
            leftOut.push(`library/${dir}/${a.slug} (image missing)`);
            continue;
          }
          const file = `library/${dir}/${a.slug}.${ext(key)}`;
          await add(file, bytes);
          (library[dir] ??= []).push({ id: a.slug, name: a.name, file });
        }

        // storyboards/: one board per scene, with its review notes as in the sample.
        const reviewNotes: Record<string, unknown>[] = [];
        for (const sc of d.scenes) {
          const board = d.boards.find((b) => b.sceneId === sc.id);
          const bytes = board?.imageKey ? await store.get(board.imageKey) : null;
          if (bytes) await add(`storyboards/${sc.code}_storyboard.png`, bytes);
          else leftOut.push(`storyboards/${sc.code}_storyboard.png (no board yet)`);
          const mine = d.shots.filter((x) => x.s.sceneId === sc.id);
          const rows = mine.map(({ s, review, panelStatus }) => ({
            shotId: s.code,
            verdict: !review
              ? "NOT REVIEWED"
              : review.verdict === "pass"
                ? "APPROVE"
                : review.verdict === "warn"
                  ? "APPROVE, CHECK"
                  : panelStatus === "approved"
                    ? "APPROVED BY A PERSON"
                    : "CHANGE",
            note: review?.note ?? "",
            score: review?.score ?? null,
          }));
          const passed = rows.filter((r) => r.verdict === "APPROVE").length;
          const checks = rows.filter((r) => r.verdict !== "APPROVE").map((r) => r.shotId);
          const across = [
            `${passed} of ${rows.length} panels passed the AI review without notes.`,
            checks.length
              ? `Notes to carry into the final images: ${checks.join(", ")}.`
              : "No notes to carry forward.",
          ];
          const result =
            sc.boardStatus === "approved"
              ? `board approved${checks.length ? `, ${checks.length} ${checks.length === 1 ? "note" : "notes"} carried into the final images` : ""}.`
              : "board not approved yet.";
          await add(
            `storyboards/${sc.code}_storyboard_review.pdf`,
            await reviewNotesPdf({
              filmTitle: title,
              sceneNumber: sc.ordinal,
              sceneName: sc.name,
              rows,
              across,
              result,
            }),
          );
          reviewNotes.push({ scene: sc.code, kind: "storyboard", rows, across, result });
        }

        // keyframes/: one 16:9 image per shot (approved), S03_SH03.png and S03_SH03_end.png.
        const current = currentKeyframes(d);
        const manifestShots = new Map<string, Record<string, unknown>[]>();
        for (const { s } of d.shots) {
          for (const slot of ["start", "end"] as const) {
            const kf = current.get(`${s.id}:${slot}`);
            if (!kf) continue;
            const name = slot === "start" ? `${s.code}.png` : `${s.code}_end.png`;
            if (kf.k.status !== "approved") {
              leftOut.push(`keyframes/${name} (not approved yet)`);
              continue;
            }
            const bytes = kf.k.imageKey ? await store.get(kf.k.imageKey) : null;
            if (!bytes) {
              leftOut.push(`keyframes/${name} (image missing)`);
              continue;
            }
            await add(`keyframes/${name}`, bytes);
            const list = manifestShots.get(s.id) ?? [];
            list.push({
              slot,
              file: `keyframes/${name}`,
              url: null,
              sha256: createHash("sha256").update(bytes).digest("hex"),
              review_score: kf.r?.score ?? null,
            });
            manifestShots.set(s.id, list);
            reviewNotes.push({
              shot: s.code,
              slot,
              kind: "keyframe",
              verdict: kf.r?.verdict ?? null,
              score: kf.r?.score ?? null,
              note: kf.r?.note ?? null,
            });
          }
        }

        // subtitles/: one .srt per scene.
        const timed = (s: Data["shots"][number]["s"]) => ({
          code: s.code,
          seconds: s.seconds,
          dialogue: (s.dialogue as { speaker: string; line: string } | null) ?? null,
          sound: s.sound ?? "",
        });
        for (const sc of d.scenes)
          await add(
            `subtitles/${sc.code}.srt`,
            Buffer.from(
              sceneSrt(d.shots.filter((x) => x.s.sceneId === sc.id).map((x) => timed(x.s))),
            ),
          );

        // Reports: usage log (brief columns) and cost per shot; totals equal the ledger.
        const usage: UsageRow[] = d.usage.map((u) => ({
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
        }));
        const shotInfo: ShotInfo[] = d.shots.map(({ s }) => {
          const spec = d.bible.get(`shots/${s.code}`) as ShotFile | undefined;
          return {
            code: s.code,
            cast: s.castSlugs,
            location: s.locationSlug,
            faces: spec?.faces ?? {},
            timeOfDay: spec?.timeOfDay ?? "",
          };
        });
        await add("usage-log.csv", Buffer.from(usageLogCsv(usage)));
        await add("cost-per-shot.csv", Buffer.from(costPerShotCsv(costPerShot(usage, shotInfo))));
        await add("review-notes.json", Buffer.from(JSON.stringify(reviewNotes, null, 2)));
        await add(
          "comments.json",
          Buffer.from(
            JSON.stringify(
              d.threads.map((t) => ({
                id: t.id,
                target: { type: t.targetType, id: t.targetId },
                area: t.areaJson,
                at_seconds: t.atSeconds,
                kind: t.kind,
                status: t.status,
                comments: d.comments
                  .filter((c) => c.c.threadId === t.id)
                  .map((c) => ({
                    author: c.author,
                    body: c.c.body,
                    at: c.c.createdAt.toISOString(),
                  })),
              })),
              null,
              2,
            ),
          ),
        );

        // manifest.json for the voice and video tracks (KICKOFF 6.4).
        let start = 0;
        const totalMicros = usage.reduce((n, u) => n + u.costMicros, 0);
        const manifest = {
          project: { id: d.project.id, name: d.project.name },
          film: {
            title,
            aspect: "16:9",
            fps: 24,
            runtime_s: d.shots.reduce((n, x) => n + x.s.seconds, 0),
          },
          scenes: d.scenes.map((sc) => ({
            id: sc.code,
            name: sc.name,
            time_of_day: sc.timeOfDay,
            subtitles: `subtitles/${sc.code}.srt`,
            shots: d.shots
              .filter((x) => x.s.sceneId === sc.id)
              .map(({ s }) => {
                const shot = {
                  id: s.code,
                  start_s: start,
                  seconds: s.seconds,
                  framing: s.framing,
                  camera: s.camera,
                  characters: s.castSlugs,
                  location: s.locationSlug,
                  action: s.action,
                  emotion: s.emotion,
                  sound: s.sound,
                  dialogue: s.dialogue ?? null,
                  keyframes: manifestShots.get(s.id) ?? [],
                };
                start += s.seconds;
                return shot;
              }),
          })),
          library: {
            characters: library.characters ?? [],
            expressions: library.expressions ?? [],
            locations: library.locations ?? [],
            environments: library.environments ?? [],
            props: library.props ?? [],
          },
          cost_usd_total: Math.round(totalMicros) / 1_000_000,
          generated_at: new Date().toISOString(),
        };
        const manifestJson = Buffer.from(JSON.stringify(manifest, null, 2));
        await add("manifest.json", manifestJson);
        await add(
          "README.txt",
          Buffer.from(
            [
              `${title}: ${APP_NAME} export`,
              "",
              "library/      approved references (characters, locations, plus expressions, environments, props, style)",
              "storyboards/  one board per scene with its AI review notes (PDF)",
              "keyframes/    one 16:9 keyframe per shot (S03_SH03.png), end frames for moving shots (_end)",
              "subtitles/    one .srt per scene",
              "manifest.json for the voice and video tracks; usage-log.csv; cost-per-shot.csv;",
              "review-notes.json; comments.json",
              "",
              leftOut.length
                ? `Left out:\n${leftOut.map((x) => `  ${x}`).join("\n")}`
                : "Nothing was left out.",
              "",
            ].join("\n"),
          ),
        );

        const sizeBytes = await zip.finish();
        await upload.finish();
        const manifestKey = `${base}/manifest.json`;
        await store.put(manifestKey, manifestJson, "application/json");
        await withTenant(db, ref.tenantId, (tx) =>
          tx
            .update(tables.exportJob)
            .set({
              status: "ready",
              statusNote: leftOut.length
                ? `${leftOut.length} items left out; see README.txt in the ZIP.`
                : null,
              objectKey: zipKey,
              manifestKey,
              sha256: hash.digest("hex"),
              sizeBytes,
              summaryJson: { files: files.length, leftOut, costUsd: manifest.cost_usd_total },
              completedAt: new Date(),
            })
            .where(eq(tables.exportJob.id, ref.exportId)),
        );
        await withTenant(db, ref.tenantId, async (tx) => {
          const requestedBy = (
            await tx
              .select({ by: tables.exportJob.requestedBy })
              .from(tables.exportJob)
              .where(eq(tables.exportJob.id, ref.exportId))
              .limit(1)
          )[0]?.by;
          await tx.insert(tables.auditEvent).values({
            tenantId: ref.tenantId,
            actorMemberId: requestedBy ?? null,
            action: "export.ready",
            entityType: "export",
            entityId: ref.exportId,
            detail: {
              projectId: ref.projectId,
              projectName: d.project?.name ?? null,
              files: files.length,
            },
          });
        });
        await changed(ref.projectId);
        return { sizeBytes, files: files.length };
      } catch (err) {
        await upload.abort();
        throw err;
      }
    },

    async exportFailed(input) {
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .update(tables.exportJob)
          .set({ status: "failed", statusNote: input.note })
          .where(eq(tables.exportJob.id, input.exportId)),
      );
      await changed(input.projectId);
    },

    async exportNotify(input) {
      const row = await exportRow(input);
      if (!row.requestedBy) return [];
      return withTenant(db, input.tenantId, async (tx) => {
        const project = (
          await tx
            .select({ name: tables.project.name })
            .from(tables.project)
            .where(eq(tables.project.id, input.projectId))
            .limit(1)
        )[0];
        const link = `/projects/${input.projectId}/export`;
        const r = await tx
          .insert(tables.notification)
          .values({
            tenantId: input.tenantId,
            memberId: row.requestedBy ?? "",
            event: "export_ready",
            payload: {
              event: "export_ready",
              projectId: input.projectId,
              projectName: project?.name ?? "",
              actorName: APP_NAME,
              title: "Your export is ready",
              body: row.statusNote ?? "Download the ZIP or send it to the voice and video tracks.",
              link,
              url: `${deps.webAppUrl.replace(/\/$/, "")}${link}`,
            },
            channels: ["in_app", "email"],
          })
          .returning({ id: tables.notification.id });
        return r.map((x) => x.id);
      });
    },

    async webhookTargets(input) {
      const rows = await withTenant(db, input.tenantId, (tx) =>
        tx
          .select({ id: tables.webhookEndpoint.id })
          .from(tables.webhookEndpoint)
          .where(
            and(
              eq(tables.webhookEndpoint.track, input.track),
              eq(tables.webhookEndpoint.active, true),
            ),
          ),
      );
      return rows.map((r) => r.id);
    },

    async webhookDeliver(input) {
      if (!deps.webhookSecret)
        throw ApplicationFailure.nonRetryable(
          "TRACK_WEBHOOK_SECRET is not set on the worker",
          "WebhookRefused",
        );
      const row = await exportRow(input);
      if (row.status !== "ready" || !row.manifestKey || !row.objectKey)
        throw ApplicationFailure.nonRetryable("The export is not ready", "WebhookRefused");
      const endpoint = (
        await withTenant(db, input.tenantId, (tx) =>
          tx
            .select()
            .from(tables.webhookEndpoint)
            .where(eq(tables.webhookEndpoint.id, input.endpointId))
            .limit(1),
        )
      )[0];
      if (!endpoint) throw ApplicationFailure.nonRetryable("Endpoint not found", "WebhookRefused");
      // Fresh short-lived links: the receiver downloads straight away.
      const manifest = JSON.parse((await store.get(row.manifestKey))?.toString() ?? "{}") as {
        scenes?: { shots?: { keyframes?: { file: string; url: string | null }[] }[] }[];
      };
      const keyframeKeys = await withTenant(db, input.tenantId, (tx) =>
        tx
          .select({
            code: tables.shot.code,
            slot: tables.keyframe.slot,
            key: tables.keyframe.imageKey,
          })
          .from(tables.keyframe)
          .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
          .innerJoin(tables.keyframeRun, eq(tables.keyframeRun.id, tables.keyframe.runId))
          .where(
            and(
              eq(tables.keyframeRun.projectId, input.projectId),
              eq(tables.keyframe.status, "approved"),
            ),
          ),
      );
      for (const sc of manifest.scenes ?? [])
        for (const sh of sc.shots ?? [])
          for (const k of sh.keyframes ?? []) {
            const hit = keyframeKeys.find(
              (x) => k.file === `keyframes/${x.slot === "end" ? `${x.code}_end` : x.code}.png`,
            );
            if (hit?.key) k.url = await store.presignGet(hit.key, 900);
          }
      const body = JSON.stringify({
        event: "storyforge.export.ready",
        track: input.track,
        export: {
          id: row.id,
          sha256: row.sha256,
          size_bytes: row.sizeBytes,
          zip_url: await store.presignGet(row.objectKey, 900, "fableon-export.zip"),
          expires_in_s: 900,
        },
        manifest,
      });
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac("sha256", deps.webhookSecret).update(`${t}.${body}`).digest("hex");
      const delivery = (
        await withTenant(db, input.tenantId, (tx) =>
          tx
            .insert(tables.webhookDelivery)
            .values({
              tenantId: input.tenantId,
              endpointId: endpoint.id,
              event: "storyforge.export.ready",
              payload: { exportId: row.id, track: input.track },
              status: "pending",
            })
            .returning({ id: tables.webhookDelivery.id }),
        )
      )[0];
      let status = 0;
      try {
        const res = await http(endpoint.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "StoryForge-Signature": `t=${t},v1=${sig}`,
            "StoryForge-Delivery": delivery?.id ?? "",
          },
          body,
          signal: AbortSignal.timeout(15_000),
        });
        status = res.status;
      } catch {
        status = 0;
      }
      const ok = status >= 200 && status < 300;
      await withTenant(db, input.tenantId, (tx) =>
        tx
          .update(tables.webhookDelivery)
          .set({ status: ok ? "delivered" : "failed", attempts: 1, lastStatusCode: status || null })
          .where(eq(tables.webhookDelivery.id, delivery?.id ?? "")),
      );
      if (ok) return status;
      if (status >= 400 && status < 500 && status !== 408 && status !== 429)
        throw ApplicationFailure.nonRetryable(
          `The ${input.track} track refused the delivery (${status})`,
          "WebhookRefused",
        );
      throw new Error(`The ${input.track} track did not answer (${status || "no response"})`);
    },
  };
}
