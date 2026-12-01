import { createDb, type DbHandle, SEED } from "@storyforge/db";
import { ObjectStore } from "@storyforge/server-kit";
import type { Client as TemporalClient } from "@temporalio/client";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { devAuthenticator } from "../src/auth";
import { Directory } from "../src/services/directory";
import { APP_URL, OWNER_URL, REDIS_URL } from "./urls";

const [KAVIN, PRIYA] = SEED.members;
const SCENE = "0190f0a0-0000-7000-8000-0000000c0007";
const SH1 = "0190f0a0-0000-7000-8000-0000000c7001";
const SH2 = "0190f0a0-0000-7000-8000-0000000c7002";
const RUN = "0190f0a0-0000-7000-8000-0000000c7100";
const KF_PASS = "0190f0a0-0000-7000-8000-0000000c7201";
const KF_FAIL = "0190f0a0-0000-7000-8000-0000000c7202";

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
let owner: pg.Client;
let key = 0;
const started: { type: string; workflowId: string; args: unknown[]; reuse?: string | undefined }[] =
  [];
const fakeTemporal = {
  workflow: {
    start: (
      type: string,
      opts: { workflowId: string; args: unknown[]; workflowIdReusePolicy?: string },
    ) => {
      started.push({
        type,
        workflowId: opts.workflowId,
        args: opts.args,
        reuse: opts.workflowIdReusePolicy,
      });
      return Promise.resolve({});
    },
  },
} as unknown as TemporalClient;

const as = (user: string) => ({ "x-dev-tenant-id": SEED.tenantId, "x-dev-user-id": user });
const idem = () => ({ "idempotency-key": `kf-test-${Date.now()}-${++key}` });
const base = `/v1/projects/${SEED.projectId}`;

beforeAll(async () => {
  owner = new pg.Client({ connectionString: OWNER_URL });
  await owner.connect();
  const t = SEED.tenantId;
  const p = SEED.projectId;
  await owner.query(
    `insert into scene (id, tenant_id, project_id, code, name, ordinal, time_of_day, board_status)
     values ($1, $2, $3, 'S07', 'Seventh', 7, 'dusk', 'approved') on conflict do nothing`,
    [SCENE, t, p],
  );
  await owner.query(
    `insert into shot (id, tenant_id, project_id, scene_id, code, ordinal, seconds, framing, camera, action, location_slug, dialogue, sound)
     values ($1, $2, $3, $4, 'S07_SH01', 1, 5, 'Wide', 'Static', 'Theo sits', 'pasture', '{"speaker":"Theo","line":"Nothing ever happens up here."}', 'Crickets'),
            ($5, $2, $3, $4, 'S07_SH02', 2, 4, 'Medium', 'Static', 'A wolf', 'forest', null, 'A twig snaps')
     on conflict do nothing`,
    [SH1, t, p, SCENE, SH2],
  );
  await owner.query(
    `insert into keyframe_run (id, tenant_id, project_id, workflow_id, lane, flow, config_json, status, cost_estimate_usd)
     values ($1, $2, $3, 'keyframe-run-test', 'live', 'scene', '{}', 'completed', 1) on conflict do nothing`,
    [RUN, t, p],
  );
  await owner.query(
    `insert into keyframe (id, tenant_id, run_id, shot_id, slot, attempt, status, image_key)
     values ($1, $2, $3, $4, 'start', 1, 'awaiting_approval', 'k/1.png'),
            ($5, $2, $3, $6, 'start', 1, 'needs_human', 'k/2.png') on conflict do nothing`,
    [KF_PASS, t, RUN, SH1, KF_FAIL, SH2],
  );

  db = createDb(APP_URL, { max: 4 });
  redis = new Redis(REDIS_URL);
  const directory = new Directory(db.db, null);
  app = await buildApp({
    db: db.db,
    redis,
    redisSub: new Redis(REDIS_URL),
    temporal: () => Promise.resolve(fakeTemporal),
    auth: devAuthenticator(directory),
    directory,
    store: new ObjectStore({
      endpoint: "http://localhost:9000",
      bucket: "storyforge-test",
      accessKeyId: "storyforge",
      secretAccessKey: "storyforge-dev-secret",
    }),
    queuePrefix: "test",
    corsOrigins: ["http://localhost:3000"],
    logLevel: "silent",
  });
  await app.ready();
});

afterAll(async () => {
  await owner.end();
  await app.close();
  await redis.quit();
  await db.close();
});

describe("review keyframes", () => {
  it("groups keyframes by scene with their status", async () => {
    const res = await app.inject({ url: `${base}/keyframes`, headers: as(PRIYA.clerk) });
    const s = res.json<{ scenes: { code: string; passed: number; needsHuman: number }[] }>().scenes;
    expect(s.find((x) => x.code === "S07")).toMatchObject({ passed: 1, needsHuman: 1 });
  });

  it("asks before accepting a failed keyframe, and records the override", async () => {
    const plain = await app.inject({
      method: "POST",
      url: `${base}/keyframes/${KF_FAIL}/approve`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {},
    });
    expect(plain.statusCode).toBe(409);
    const anyway = await app.inject({
      method: "POST",
      url: `${base}/keyframes/${KF_FAIL}/approve`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { override: true },
    });
    expect(anyway.statusCode).toBe(202);
    const a = await owner.query(
      "select decision from approval where entity_type = 'keyframe' and version_id = $1",
      [KF_FAIL],
    );
    expect(a.rows[0]).toMatchObject({ decision: "accepted_anyway" });
  });

  it("approves every passed keyframe of a scene in one click", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/keyframes/approve-passed`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { sceneId: SCENE },
    });
    expect(res.json()).toEqual({ approved: 1 });
  });

  it("redraws with a note as the next version, through a workflow", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/keyframes/${KF_PASS}/redraw`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {
        comment: "softer light on Theo",
        area: { x: 10, y: 10, w: 20, h: 20 },
        fixChecks: ["expression", "continuity"],
      },
    });
    expect(res.statusCode).toBe(202);
    const wf = started.find((s) => s.type === "keyframeRedrawWorkflow");
    expect(wf?.workflowId).toBe(`keyframe-redraw-${KF_PASS}-2`);
    // A redraw the image API refused leaves no new version; the person can try again.
    expect(wf?.reuse).toBe("ALLOW_DUPLICATE");
    expect(wf?.args[0]).toMatchObject({
      rowAttempt: 2,
      comment: "softer light on Theo",
      previousStatus: "approved",
      fixChecks: ["expression", "continuity"],
    });
    const again = await app.inject({
      method: "POST",
      url: `${base}/keyframes/${KF_PASS}/redraw`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { comment: "again", area: null },
    });
    expect(again.statusCode).toBe(409);
    const unknownCheck = await app.inject({
      method: "POST",
      url: `${base}/keyframes/${KF_PASS}/redraw`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { comment: "fix it", area: null, fixChecks: ["vibes"] },
    });
    expect(unknownCheck.statusCode).toBe(400);
  });
});

describe("recent activity", () => {
  it("shows readable milestones and leaves out the run monitor's own lines", async () => {
    await owner.query(
      `insert into audit_event (id, tenant_id, action, entity_type, entity_id, detail)
       values (gen_random_uuid(), $1, 'run.event', 'keyframe_run', $2, '{"text":"S01: drawing 8 keyframes."}')`,
      [SEED.tenantId, RUN],
    );
    const res = await app.inject({ url: "/v1/activity?limit=50", headers: as(PRIYA.clerk) });
    const items = res.json<{
      items: { action: string; text: string; projectName: string | null }[];
    }>().items;
    expect(items.some((i) => i.action === "run.event")).toBe(false);
    expect(items.some((i) => i.text === "accepted keyframe S07_SH02")).toBe(true);
    expect(items.some((i) => i.text === "approved 1 keyframe in S07")).toBe(true);
  });
});

describe("animatic", () => {
  it("times shots at the planner's durations with subtitles", async () => {
    const res = await app.inject({ url: `${base}/animatic`, headers: as(PRIYA.clerk) });
    const v = res.json<{
      scenes: {
        code: string;
        start: number;
        end: number;
        shots: { code: string; start: number; end: number; subtitle: string; source: string }[];
      }[];
    }>();
    const s7 = v.scenes.find((s) => s.code === "S07");
    expect(s7 && s7.end - s7.start).toBe(9);
    const shots = s7?.shots ?? [];
    expect(shots.map((x) => [x.code, x.end - x.start, x.subtitle])).toEqual([
      ["S07_SH01", 5, "THEO: Nothing ever happens up here."],
      ["S07_SH02", 4, "[A twig snaps]"],
    ]);
  });

  it("downloads one scene's subtitles as an .srt file", async () => {
    const res = await app.inject({ url: `${base}/animatic/S07.srt`, headers: as(PRIYA.clerk) });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="S07.srt"');
    expect(res.body).toBe(
      "1\n00:00:00,000 --> 00:00:05,000\nTHEO: Nothing ever happens up here.\n\n2\n00:00:05,000 --> 00:00:09,000\n[A twig snaps]\n",
    );
  });

  it("keeps a timeline comment at its moment for other people", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/threads`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {
        targetType: "animatic",
        targetId: SEED.projectId,
        atSeconds: 50,
        body: "Hold this beat longer",
      },
    });
    expect(res.statusCode).toBe(201);
    const list = await app.inject({
      url: `${base}/threads?targetType=animatic`,
      headers: as(PRIYA.clerk),
    });
    expect(list.json<{ items: { atSeconds: number }[] }>().items[0]).toMatchObject({
      atSeconds: 50,
    });
  });
});
