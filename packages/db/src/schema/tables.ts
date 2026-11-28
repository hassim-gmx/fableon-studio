import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { uuidv7 } from "uuidv7";
import { createdAt, id, tenantId, ts, updatedAt } from "./columns";
import {
  approvalDecisionEnum,
  assetKindEnum,
  assetSourceEnum,
  batchStatusEnum,
  commentTargetEnum,
  deliveryStatusEnum,
  exportStatusEnum,
  imageQualityEnum,
  itemStatusEnum,
  jobStatusEnum,
  keyframeSlotEnum,
  laneEnum,
  memberRoleEnum,
  planStatusEnum,
  projectRoleEnum,
  projectStatusEnum,
  projectStepEnum,
  qualityModeEnum,
  reviewTargetEnum,
  reviewVerdictEnum,
  runFlowEnum,
  runStatusEnum,
  threadKindEnum,
  threadStatusEnum,
  versionSourceEnum,
  webhookTrackEnum,
} from "./enums";

/** Money is stored as numeric(14,6) USD. The gateway does arithmetic in integer micro-dollars. */
const money = (name: string) => numeric(name, { precision: 14, scale: 6, mode: "number" });

// ---------------------------------------------------------------------------------------------
// Tenancy
// ---------------------------------------------------------------------------------------------

/** One row per Clerk organisation. tenant_id equals id so row-level security is uniform. */
export const organization = pgTable(
  "organization",
  {
    id: id(),
    tenantId: tenantId(),
    clerkOrgId: text("clerk_org_id").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    budgetCapUsd: money("budget_cap_usd"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("organization_clerk_org_id_uq").on(t.clerkOrgId),
    uniqueIndex("organization_slug_uq").on(t.slug),
  ],
);

export const member = pgTable(
  "member",
  {
    id: id(),
    tenantId: tenantId(),
    clerkUserId: text("clerk_user_id").notNull(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    title: text("title"),
    role: memberRoleEnum("role").notNull().default("member"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("member_tenant_user_uq").on(t.tenantId, t.clerkUserId)],
);

export const project = pgTable(
  "project",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    status: projectStatusEnum("status").notNull().default("draft"),
    currentStep: projectStepEnum("current_step").notNull().default("import"),
    aspect: text("aspect").notNull().default("16:9"),
    fps: smallint("fps").notNull().default(24),
    qualityMode: qualityModeEnum("quality_mode").notNull().default("draft"),
    budgetCapUsd: money("budget_cap_usd"),
    createdBy: uuid("created_by").references(() => member.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("project_tenant_slug_uq").on(t.tenantId, t.slug),
    index("project_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

export const projectMember = pgTable(
  "project_member",
  {
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    role: projectRoleEnum("role").notNull().default("editor"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.memberId] }),
    index("project_member_member_idx").on(t.memberId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Plan and Production Bible
// ---------------------------------------------------------------------------------------------

export const plan = pgTable(
  "plan",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    sourceObjectKey: text("source_object_key").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    sourceBytes: integer("source_bytes").notNull(),
    pageCount: smallint("page_count"),
    parsedJson: jsonb("parsed_json"),
    headerCounts: jsonb("header_counts"),
    validationJson: jsonb("validation_json"),
    status: planStatusEnum("status").notNull().default("uploaded"),
    approvedAt: ts("approved_at"),
    approvedBy: uuid("approved_by").references(() => member.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("plan_project_version_uq").on(t.projectId, t.version)],
);

/** One versioned JSON file of the Production Bible (KICKOFF 2.5). Rows are never updated in place. */
export const bibleFile = pgTable(
  "bible_file",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    version: integer("version").notNull(),
    json: jsonb("json").notNull(),
    sha256: text("sha256").notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
    createdBy: uuid("created_by").references(() => member.id),
    approvedAt: ts("approved_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bible_file_project_path_version_uq").on(t.projectId, t.path, t.version),
    uniqueIndex("bible_file_current_uq")
      .on(t.projectId, t.path)
      .where(sql`${t.isCurrent}`),
  ],
);

// ---------------------------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------------------------

export const asset = pgTable(
  "asset",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    kind: assetKindEnum("kind").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    biblePath: text("bible_path"),
    source: assetSourceEnum("source").notNull().default("generated"),
    status: itemStatusEnum("status").notNull().default("queued"),
    currentVersionId: uuid("current_version_id"),
    lockedVersionId: uuid("locked_version_id"),
    /** Why the asset needs a person (failed checks, generation error), shown on its card. */
    statusNote: text("status_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("asset_project_kind_slug_uq").on(t.projectId, t.kind, t.slug),
    index("asset_project_status_idx").on(t.projectId, t.status),
  ],
);

/**
 * input_refs records the exact Bible file versions and reference versions a generation used.
 * Staleness is computed from it: when a referenced version is superseded, the row is stale.
 */
const generatedColumns = () => ({
  imageKey: text("image_key"),
  width: integer("width"),
  height: integer("height"),
  quality: imageQualityEnum("quality"),
  promptHash: text("prompt_hash"),
  promptSpecJson: jsonb("prompt_spec_json"),
  inputRefs: jsonb("input_refs"),
  reviewId: uuid("review_id"),
  attempt: smallint("attempt").notNull().default(1),
  status: itemStatusEnum("status").notNull().default("queued"),
  costUsd: money("cost_usd").notNull().default(0),
});

export const assetVersion = pgTable(
  "asset_version",
  {
    id: id(),
    tenantId: tenantId(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => asset.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    source: versionSourceEnum("source").notNull().default("generated"),
    parentVersionId: uuid("parent_version_id"),
    ...generatedColumns(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("asset_version_asset_version_uq").on(t.assetId, t.version)],
);

// ---------------------------------------------------------------------------------------------
// Scenes, shots, panels, boards
// ---------------------------------------------------------------------------------------------

export const scene = pgTable(
  "scene",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    ordinal: smallint("ordinal").notNull(),
    timeOfDay: text("time_of_day").notNull(),
    locationSlugs: text("location_slugs")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Storyboard progress for the scene (queued, generating, in_review, awaiting_approval, needs_human, approved). */
    boardStatus: itemStatusEnum("board_status").notNull().default("queued"),
    boardNote: text("board_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("scene_project_code_uq").on(t.projectId, t.code)],
);

export const shot = pgTable(
  "shot",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    sceneId: uuid("scene_id")
      .notNull()
      .references(() => scene.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    ordinal: smallint("ordinal").notNull(),
    seconds: numeric("seconds", { precision: 6, scale: 2, mode: "number" }).notNull(),
    framing: text("framing").notNull(),
    camera: text("camera").notNull(),
    angle: text("angle"),
    action: text("action").notNull(),
    dialogue: jsonb("dialogue"),
    emotion: text("emotion"),
    sound: text("sound"),
    castSlugs: text("cast_slugs")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    locationSlug: text("location_slug").notNull(),
    keyframePlan: jsonb("keyframe_plan")
      .notNull()
      .default(sql`'{"slots":["start"]}'::jsonb`),
    /** The panel version shown on the board; reverting moves this pointer and costs nothing. */
    currentPanelVersionId: uuid("current_panel_version_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("shot_project_code_uq").on(t.projectId, t.code),
    index("shot_scene_idx").on(t.sceneId, t.ordinal),
  ],
);

export const panelVersion = pgTable(
  "panel_version",
  {
    id: id(),
    tenantId: tenantId(),
    shotId: uuid("shot_id")
      .notNull()
      .references(() => shot.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    parentVersionId: uuid("parent_version_id"),
    ...generatedColumns(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("panel_version_shot_version_uq").on(t.shotId, t.version)],
);

/** A composed board PNG (code-composed, zero model cost) and the exact panel versions it shows. */
export const boardVersion = pgTable(
  "board_version",
  {
    id: id(),
    tenantId: tenantId(),
    sceneId: uuid("scene_id")
      .notNull()
      .references(() => scene.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    imageKey: text("image_key"),
    panelVersionIds: uuid("panel_version_ids").array().notNull(),
    layout: text("layout").notNull(),
    status: itemStatusEnum("status").notNull().default("queued"),
    reviewId: uuid("review_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("board_version_scene_version_uq").on(t.sceneId, t.version)],
);

// ---------------------------------------------------------------------------------------------
// Keyframe runs
// ---------------------------------------------------------------------------------------------

export const keyframeRun = pgTable(
  "keyframe_run",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    workflowId: text("workflow_id").notNull(),
    lane: laneEnum("lane").notNull(),
    flow: runFlowEnum("flow").notNull(),
    configJson: jsonb("config_json").notNull(),
    inputsSnapshot: jsonb("inputs_snapshot"),
    status: runStatusEnum("status").notNull().default("scheduled"),
    /** What the run is doing or why it stopped, in plain words for the monitor. */
    statusNote: text("status_note"),
    /** While paused at a gate: the scene waiting for approval (null when paused for failures). */
    gateSceneId: uuid("gate_scene_id"),
    costEstimateUsd: money("cost_estimate_usd").notNull(),
    costActualUsd: money("cost_actual_usd").notNull().default(0),
    budgetCapUsd: money("budget_cap_usd"),
    eta: ts("eta"),
    startedBy: uuid("started_by").references(() => member.id),
    scheduledFor: ts("scheduled_for"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("keyframe_run_workflow_uq").on(t.workflowId),
    index("keyframe_run_project_idx").on(t.projectId, t.createdAt),
  ],
);

export const keyframe = pgTable(
  "keyframe",
  {
    id: id(),
    tenantId: tenantId(),
    runId: uuid("run_id")
      .notNull()
      .references(() => keyframeRun.id, { onDelete: "cascade" }),
    shotId: uuid("shot_id")
      .notNull()
      .references(() => shot.id, { onDelete: "cascade" }),
    slot: keyframeSlotEnum("slot").notNull(),
    parentKeyframeId: uuid("parent_keyframe_id"),
    ...generatedColumns(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("keyframe_run_shot_slot_attempt_uq").on(t.runId, t.shotId, t.slot, t.attempt),
  ],
);

export const review = pgTable(
  "review",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    targetType: reviewTargetEnum("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    verdict: reviewVerdictEnum("verdict").notNull(),
    score: smallint("score").notNull(),
    checksJson: jsonb("checks_json").notNull(),
    scoresJson: jsonb("scores_json"),
    identityScore: numeric("identity_score", { precision: 5, scale: 4, mode: "number" }),
    note: text("note").notNull(),
    fixDelta: text("fix_delta"),
    model: text("model").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("review_target_idx").on(t.targetType, t.targetId)],
);

export const batchJob = pgTable(
  "batch_job",
  {
    id: id(),
    tenantId: tenantId(),
    runId: uuid("run_id").references(() => keyframeRun.id, { onDelete: "set null" }),
    openaiBatchId: text("openai_batch_id"),
    model: text("model").notNull(),
    endpoint: text("endpoint").notNull(),
    requestCount: integer("request_count").notNull(),
    status: batchStatusEnum("status").notNull().default("building"),
    inputFileId: text("input_file_id"),
    outputFileId: text("output_file_id"),
    errorFileId: text("error_file_id"),
    submittedAt: ts("submitted_at"),
    completedAt: ts("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("batch_job_openai_id_uq").on(t.openaiBatchId)],
);

// ---------------------------------------------------------------------------------------------
// Approvals, comments, notifications (approval is append-only: see migration grants)
// ---------------------------------------------------------------------------------------------

export const approval = pgTable(
  "approval",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    versionId: uuid("version_id"),
    decision: approvalDecisionEnum("decision").notNull(),
    comment: text("comment"),
    actorMemberId: uuid("actor_member_id")
      .notNull()
      .references(() => member.id),
    createdAt: createdAt(),
  },
  (t) => [index("approval_entity_idx").on(t.entityType, t.entityId)],
);

export const commentThread = pgTable(
  "comment_thread",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    targetType: commentTargetEnum("target_type").notNull(),
    targetId: text("target_id").notNull(),
    targetVersionId: uuid("target_version_id"),
    areaJson: jsonb("area_json"),
    atSeconds: numeric("at_seconds", { precision: 8, scale: 2, mode: "number" }),
    kind: threadKindEnum("kind").notNull().default("comment"),
    status: threadStatusEnum("status").notNull().default("open"),
    assigneeMemberId: uuid("assignee_member_id").references(() => member.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => member.id),
    resolvedAt: ts("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => member.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("comment_thread_target_idx").on(t.projectId, t.targetType, t.targetId),
    index("comment_thread_status_idx").on(t.projectId, t.status),
  ],
);

export const comment = pgTable(
  "comment",
  {
    id: id(),
    tenantId: tenantId(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => commentThread.id, { onDelete: "cascade" }),
    authorMemberId: uuid("author_member_id")
      .notNull()
      .references(() => member.id),
    body: text("body").notNull(),
    mentions: uuid("mentions")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
    editedAt: ts("edited_at"),
  },
  (t) => [index("comment_thread_idx").on(t.threadId, t.createdAt)],
);

export const notification = pgTable(
  "notification",
  {
    id: id(),
    tenantId: tenantId(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: jsonb("payload").notNull(),
    channels: text("channels").array().notNull(),
    readAt: ts("read_at"),
    sentAt: ts("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notification_member_unread_idx")
      .on(t.memberId, t.createdAt)
      .where(sql`${t.readAt} is null`),
  ],
);

export const notificationPreference = pgTable(
  "notification_preference",
  {
    tenantId: tenantId(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    inApp: boolean("in_app").notNull().default(true),
    email: boolean("email").notNull().default(true),
    slack: boolean("slack").notNull().default(false),
    push: boolean("push").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.event] })],
);

export const pushSubscription = pgTable(
  "push_subscription",
  {
    id: id(),
    tenantId: tenantId(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscription_endpoint_uq").on(t.endpoint)],
);

// ---------------------------------------------------------------------------------------------
// Ledger, jobs, exports, webhooks, audit
// ---------------------------------------------------------------------------------------------

/**
 * The brief's usage ledger. Partitioned by month on `time` (hand-written in migration 0000),
 * so the primary key includes `time`. Append-only for the runtime role.
 */
export const usageLog = pgTable(
  "usage_log",
  {
    id: uuid("id")
      .notNull()
      .$defaultFn(() => uuidv7()),
    time: timestamp("time", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`now()`),
    tenantId: tenantId(),
    projectId: uuid("project_id"),
    jobId: uuid("job_id"),
    runId: uuid("run_id"),
    shotId: text("shot_id").notNull(),
    step: text("step").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    images: smallint("images").notNull().default(0),
    gpuSeconds: numeric("gpu_seconds", { precision: 10, scale: 3, mode: "number" })
      .notNull()
      .default(0),
    costUsd: money("cost_usd").notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull(),
    lane: laneEnum("lane").notNull(),
    quality: imageQualityEnum("quality"),
    attempt: smallint("attempt").notNull().default(1),
    cacheHit: boolean("cache_hit").notNull().default(false),
    requestHash: text("request_hash").notNull(),
    note: text("note"),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.time] }),
    index("usage_log_tenant_time_idx").on(t.tenantId, t.time),
    index("usage_log_project_shot_idx").on(t.projectId, t.shotId),
    index("usage_log_run_idx").on(t.runId),
  ],
);

/** Idempotency ledger for HTTP mutations and job dispatch. */
export const job = pgTable(
  "job",
  {
    id: id(),
    tenantId: tenantId(),
    idempotencyKey: text("idempotency_key").notNull(),
    kind: text("kind").notNull(),
    requestHash: text("request_hash").notNull(),
    status: jobStatusEnum("status").notNull().default("pending"),
    attempt: smallint("attempt").notNull().default(0),
    responseStatus: smallint("response_status"),
    responseJson: jsonb("response_json"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("job_tenant_idempotency_uq").on(t.tenantId, t.idempotencyKey)],
);

export const exportJob = pgTable("export", {
  id: id(),
  tenantId: tenantId(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  status: exportStatusEnum("status").notNull().default("queued"),
  /** What the export is doing or why it failed, in plain words. */
  statusNote: text("status_note"),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  /** Files in the ZIP and anything left out (for example keyframes not approved yet). */
  summaryJson: jsonb("summary_json"),
  objectKey: text("object_key"),
  manifestKey: text("manifest_key"),
  sha256: text("sha256"),
  requestedBy: uuid("requested_by").references(() => member.id),
  createdAt: createdAt(),
  completedAt: ts("completed_at"),
});

export const webhookEndpoint = pgTable("webhook_endpoint", {
  id: id(),
  tenantId: tenantId(),
  track: webhookTrackEnum("track").notNull(),
  url: text("url").notNull(),
  /** Reference to the signing secret in the secrets store, never the secret itself. */
  secretRef: text("secret_ref").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const webhookDelivery = pgTable(
  "webhook_delivery",
  {
    id: id(),
    tenantId: tenantId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoint.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: jsonb("payload").notNull(),
    status: deliveryStatusEnum("status").notNull().default("pending"),
    attempts: smallint("attempts").notNull().default(0),
    lastStatusCode: smallint("last_status_code"),
    nextAttemptAt: ts("next_attempt_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("webhook_delivery_pending_idx").on(t.status, t.nextAttemptAt)],
);

/** Append-only security and decision audit trail (KICKOFF 4.7). */
export const auditEvent = pgTable(
  "audit_event",
  {
    id: id(),
    tenantId: tenantId(),
    actorMemberId: uuid("actor_member_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    detail: jsonb("detail"),
    traceId: text("trace_id"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_event_tenant_time_idx").on(t.tenantId, t.createdAt)],
);

/**
 * What the AI has learned from corrections in a project (review failures and people's changes),
 * fed into later prompts and reviews for the same subject. One row per distinct lesson; `hits`
 * counts how often it came up, so the most common mistakes are remembered first.
 */
export const lesson = pgTable(
  "lesson",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    check: text("check").notNull(),
    text: text("text").notNull(),
    source: text("source").notNull(),
    hits: integer("hits").notNull().default(1),
    lastShotCode: text("last_shot_code"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("lesson_unique_idx").on(t.projectId, t.subject, t.check, t.text),
    index("lesson_subject_idx").on(t.projectId, t.subject, t.hits),
  ],
);

/** Every table that carries tenant_id. The RLS migration enables policies on exactly this list. */
export const TENANT_TABLES = [
  "organization",
  "member",
  "project",
  "project_member",
  "plan",
  "bible_file",
  "asset",
  "asset_version",
  "scene",
  "shot",
  "panel_version",
  "board_version",
  "keyframe_run",
  "keyframe",
  "review",
  "batch_job",
  "approval",
  "comment_thread",
  "comment",
  "notification",
  "notification_preference",
  "push_subscription",
  "usage_log",
  "job",
  "export",
  "webhook_endpoint",
  "webhook_delivery",
  "audit_event",
  "lesson",
] as const;
