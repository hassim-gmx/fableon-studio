-- Hand edit: usage_log is partitioned by month (KICKOFF 4.4). Partitions are created in 0001.
CREATE TYPE "public"."approval_decision" AS ENUM('approved', 'rejected', 'accepted_anyway');--> statement-breakpoint
CREATE TYPE "public"."asset_kind" AS ENUM('character', 'extra', 'expression_sheet', 'location', 'environment', 'prop', 'style');--> statement-breakpoint
CREATE TYPE "public"."asset_source" AS ENUM('generated', 'uploaded');--> statement-breakpoint
CREATE TYPE "public"."batch_status" AS ENUM('building', 'submitted', 'in_progress', 'completed', 'partially_failed', 'failed', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."comment_target" AS ENUM('asset', 'panel', 'board', 'keyframe', 'shot', 'animatic');--> statement-breakpoint
CREATE TYPE "public"."delivery_status" AS ENUM('pending', 'delivered', 'failed');--> statement-breakpoint
CREATE TYPE "public"."export_status" AS ENUM('queued', 'building', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."image_quality" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."item_status" AS ENUM('queued', 'generating', 'in_review', 'awaiting_approval', 'approved', 'rejected', 'failed', 'needs_human', 'stale');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('pending', 'running', 'succeeded', 'failed', 'needs_human');--> statement-breakpoint
CREATE TYPE "public"."keyframe_slot" AS ENUM('start', 'end');--> statement-breakpoint
CREATE TYPE "public"."lane" AS ENUM('live', 'overnight');--> statement-breakpoint
CREATE TYPE "public"."member_role" AS ENUM('org_admin', 'member');--> statement-breakpoint
CREATE TYPE "public"."plan_status" AS ENUM('uploaded', 'parsing', 'parsed', 'failed', 'approved');--> statement-breakpoint
CREATE TYPE "public"."project_role" AS ENUM('owner', 'editor', 'reviewer', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('draft', 'active', 'finished', 'archived');--> statement-breakpoint
CREATE TYPE "public"."project_step" AS ENUM('import', 'plan', 'library', 'boards', 'preflight', 'run', 'keyframes', 'animatic', 'export');--> statement-breakpoint
CREATE TYPE "public"."quality_mode" AS ENUM('draft', 'final');--> statement-breakpoint
CREATE TYPE "public"."review_target" AS ENUM('asset_version', 'panel_version', 'board_version', 'keyframe');--> statement-breakpoint
CREATE TYPE "public"."review_verdict" AS ENUM('pass', 'warn', 'fail');--> statement-breakpoint
CREATE TYPE "public"."run_flow" AS ENUM('all', 'scene', 'pilot');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('scheduled', 'running', 'paused', 'cancelling', 'cancelled', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."thread_kind" AS ENUM('comment', 'change');--> statement-breakpoint
CREATE TYPE "public"."thread_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."version_source" AS ENUM('generated', 'uploaded', 'edited');--> statement-breakpoint
CREATE TYPE "public"."webhook_track" AS ENUM('voice', 'video', 'custom');--> statement-breakpoint
CREATE TABLE "approval" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"version_id" uuid,
	"decision" "approval_decision" NOT NULL,
	"comment" text,
	"actor_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "asset_kind" NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"bible_path" text,
	"source" "asset_source" DEFAULT 'generated' NOT NULL,
	"status" "item_status" DEFAULT 'queued' NOT NULL,
	"current_version_id" uuid,
	"locked_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source" "version_source" DEFAULT 'generated' NOT NULL,
	"parent_version_id" uuid,
	"image_key" text,
	"width" integer,
	"height" integer,
	"quality" "image_quality",
	"prompt_hash" text,
	"prompt_spec_json" jsonb,
	"input_refs" jsonb,
	"review_id" uuid,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"status" "item_status" DEFAULT 'queued' NOT NULL,
	"cost_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"actor_member_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"detail" jsonb,
	"trace_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "batch_job" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"run_id" uuid,
	"openai_batch_id" text,
	"model" text NOT NULL,
	"endpoint" text NOT NULL,
	"request_count" integer NOT NULL,
	"status" "batch_status" DEFAULT 'building' NOT NULL,
	"input_file_id" text,
	"output_file_id" text,
	"error_file_id" text,
	"submitted_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bible_file" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"path" text NOT NULL,
	"version" integer NOT NULL,
	"json" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"image_key" text,
	"panel_version_ids" uuid[] NOT NULL,
	"layout" text NOT NULL,
	"status" "item_status" DEFAULT 'queued' NOT NULL,
	"review_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"author_member_id" uuid NOT NULL,
	"body" text NOT NULL,
	"mentions" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "comment_thread" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"target_type" "comment_target" NOT NULL,
	"target_id" text NOT NULL,
	"target_version_id" uuid,
	"area_json" jsonb,
	"at_seconds" numeric(8, 2),
	"kind" "thread_kind" DEFAULT 'comment' NOT NULL,
	"status" "thread_status" DEFAULT 'open' NOT NULL,
	"assignee_member_id" uuid,
	"created_by" uuid NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "export" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"status" "export_status" DEFAULT 'queued' NOT NULL,
	"object_key" text,
	"manifest_key" text,
	"sha256" text,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "job" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"kind" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"attempt" smallint DEFAULT 0 NOT NULL,
	"response_status" smallint,
	"response_json" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "keyframe" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"shot_id" uuid NOT NULL,
	"slot" "keyframe_slot" NOT NULL,
	"parent_keyframe_id" uuid,
	"image_key" text,
	"width" integer,
	"height" integer,
	"quality" "image_quality",
	"prompt_hash" text,
	"prompt_spec_json" jsonb,
	"input_refs" jsonb,
	"review_id" uuid,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"status" "item_status" DEFAULT 'queued' NOT NULL,
	"cost_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "keyframe_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workflow_id" text NOT NULL,
	"lane" "lane" NOT NULL,
	"flow" "run_flow" NOT NULL,
	"config_json" jsonb NOT NULL,
	"inputs_snapshot" jsonb,
	"status" "run_status" DEFAULT 'scheduled' NOT NULL,
	"cost_estimate_usd" numeric(14, 6) NOT NULL,
	"cost_actual_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
	"budget_cap_usd" numeric(14, 6),
	"eta" timestamp with time zone,
	"started_by" uuid,
	"scheduled_for" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"clerk_user_id" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text NOT NULL,
	"title" text,
	"role" "member_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"channels" text[] NOT NULL,
	"read_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preference" (
	"tenant_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"event" text NOT NULL,
	"in_app" boolean DEFAULT true NOT NULL,
	"email" boolean DEFAULT true NOT NULL,
	"slack" boolean DEFAULT false NOT NULL,
	"push" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preference_member_id_event_pk" PRIMARY KEY("member_id","event")
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"clerk_org_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"budget_cap_usd" numeric(14, 6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "panel_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shot_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"parent_version_id" uuid,
	"image_key" text,
	"width" integer,
	"height" integer,
	"quality" "image_quality",
	"prompt_hash" text,
	"prompt_spec_json" jsonb,
	"input_refs" jsonb,
	"review_id" uuid,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"status" "item_status" DEFAULT 'queued' NOT NULL,
	"cost_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plan" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source_object_key" text NOT NULL,
	"source_sha256" text NOT NULL,
	"source_bytes" integer NOT NULL,
	"page_count" smallint,
	"parsed_json" jsonb,
	"header_counts" jsonb,
	"validation_json" jsonb,
	"status" "plan_status" DEFAULT 'uploaded' NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"status" "project_status" DEFAULT 'draft' NOT NULL,
	"current_step" "project_step" DEFAULT 'import' NOT NULL,
	"aspect" text DEFAULT '16:9' NOT NULL,
	"fps" smallint DEFAULT 24 NOT NULL,
	"quality_mode" "quality_mode" DEFAULT 'draft' NOT NULL,
	"budget_cap_usd" numeric(14, 6),
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_member" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role" "project_role" DEFAULT 'editor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_member_project_id_member_id_pk" PRIMARY KEY("project_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "push_subscription" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"target_type" "review_target" NOT NULL,
	"target_id" uuid NOT NULL,
	"verdict" "review_verdict" NOT NULL,
	"score" smallint NOT NULL,
	"checks_json" jsonb NOT NULL,
	"scores_json" jsonb,
	"identity_score" numeric(5, 4),
	"note" text NOT NULL,
	"fix_delta" text,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scene" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"ordinal" smallint NOT NULL,
	"time_of_day" text NOT NULL,
	"location_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shot" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"code" text NOT NULL,
	"ordinal" smallint NOT NULL,
	"seconds" numeric(6, 2) NOT NULL,
	"framing" text NOT NULL,
	"camera" text NOT NULL,
	"angle" text,
	"action" text NOT NULL,
	"dialogue" jsonb,
	"emotion" text,
	"sound" text,
	"cast_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"location_slug" text NOT NULL,
	"keyframe_plan" jsonb DEFAULT '{"slots":["start"]}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_log" (
	"id" uuid NOT NULL,
	"time" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"job_id" uuid,
	"run_id" uuid,
	"shot_id" text NOT NULL,
	"step" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"images" smallint DEFAULT 0 NOT NULL,
	"gpu_seconds" numeric(10, 3) DEFAULT 0 NOT NULL,
	"cost_usd" numeric(14, 6) NOT NULL,
	"cost_micros" bigint NOT NULL,
	"lane" "lane" NOT NULL,
	"quality" "image_quality",
	"attempt" smallint DEFAULT 1 NOT NULL,
	"cache_hit" boolean DEFAULT false NOT NULL,
	"request_hash" text NOT NULL,
	"note" text,
	CONSTRAINT "usage_log_id_time_pk" PRIMARY KEY("id","time")
) PARTITION BY RANGE ("time");
--> statement-breakpoint
CREATE TABLE "webhook_delivery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_status_code" smallint,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoint" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"track" "webhook_track" NOT NULL,
	"url" text NOT NULL,
	"secret_ref" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_actor_member_id_member_id_fk" FOREIGN KEY ("actor_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_version" ADD CONSTRAINT "asset_version_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_job" ADD CONSTRAINT "batch_job_run_id_keyframe_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."keyframe_run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bible_file" ADD CONSTRAINT "bible_file_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bible_file" ADD CONSTRAINT "bible_file_created_by_member_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version" ADD CONSTRAINT "board_version_scene_id_scene_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scene"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_thread_id_comment_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."comment_thread"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_author_member_id_member_id_fk" FOREIGN KEY ("author_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_assignee_member_id_member_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_created_by_member_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_resolved_by_member_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export" ADD CONSTRAINT "export_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export" ADD CONSTRAINT "export_requested_by_member_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyframe" ADD CONSTRAINT "keyframe_run_id_keyframe_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."keyframe_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyframe" ADD CONSTRAINT "keyframe_shot_id_shot_id_fk" FOREIGN KEY ("shot_id") REFERENCES "public"."shot"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyframe_run" ADD CONSTRAINT "keyframe_run_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyframe_run" ADD CONSTRAINT "keyframe_run_started_by_member_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panel_version" ADD CONSTRAINT "panel_version_shot_id_shot_id_fk" FOREIGN KEY ("shot_id") REFERENCES "public"."shot"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "plan_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "plan_approved_by_member_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_created_by_member_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene" ADD CONSTRAINT "scene_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shot" ADD CONSTRAINT "shot_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shot" ADD CONSTRAINT "shot_scene_id_scene_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scene"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_endpoint_id_webhook_endpoint_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoint"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_entity_idx" ON "approval" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_project_kind_slug_uq" ON "asset" USING btree ("project_id","kind","slug");--> statement-breakpoint
CREATE INDEX "asset_project_status_idx" ON "asset" USING btree ("project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_version_asset_version_uq" ON "asset_version" USING btree ("asset_id","version");--> statement-breakpoint
CREATE INDEX "audit_event_tenant_time_idx" ON "audit_event" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "batch_job_openai_id_uq" ON "batch_job" USING btree ("openai_batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bible_file_project_path_version_uq" ON "bible_file" USING btree ("project_id","path","version");--> statement-breakpoint
CREATE UNIQUE INDEX "bible_file_current_uq" ON "bible_file" USING btree ("project_id","path") WHERE "bible_file"."is_current";--> statement-breakpoint
CREATE UNIQUE INDEX "board_version_scene_version_uq" ON "board_version" USING btree ("scene_id","version");--> statement-breakpoint
CREATE INDEX "comment_thread_idx" ON "comment" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "comment_thread_target_idx" ON "comment_thread" USING btree ("project_id","target_type","target_id");--> statement-breakpoint
CREATE INDEX "comment_thread_status_idx" ON "comment_thread" USING btree ("project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "job_tenant_idempotency_uq" ON "job" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "keyframe_run_shot_slot_attempt_uq" ON "keyframe" USING btree ("run_id","shot_id","slot","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "keyframe_run_workflow_uq" ON "keyframe_run" USING btree ("workflow_id");--> statement-breakpoint
CREATE INDEX "keyframe_run_project_idx" ON "keyframe_run" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "member_tenant_user_uq" ON "member" USING btree ("tenant_id","clerk_user_id");--> statement-breakpoint
CREATE INDEX "notification_member_unread_idx" ON "notification" USING btree ("member_id","created_at") WHERE "notification"."read_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "organization_clerk_org_id_uq" ON "organization" USING btree ("clerk_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_uq" ON "organization" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "panel_version_shot_version_uq" ON "panel_version" USING btree ("shot_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_project_version_uq" ON "plan" USING btree ("project_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "project_tenant_slug_uq" ON "project" USING btree ("tenant_id","slug");--> statement-breakpoint
CREATE INDEX "project_tenant_status_idx" ON "project" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "project_member_member_idx" ON "project_member" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscription_endpoint_uq" ON "push_subscription" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "review_target_idx" ON "review" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scene_project_code_uq" ON "scene" USING btree ("project_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "shot_project_code_uq" ON "shot" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "shot_scene_idx" ON "shot" USING btree ("scene_id","ordinal");--> statement-breakpoint
CREATE INDEX "usage_log_tenant_time_idx" ON "usage_log" USING btree ("tenant_id","time");--> statement-breakpoint
CREATE INDEX "usage_log_project_shot_idx" ON "usage_log" USING btree ("project_id","shot_id");--> statement-breakpoint
CREATE INDEX "usage_log_run_idx" ON "usage_log" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "webhook_delivery_pending_idx" ON "webhook_delivery" USING btree ("status","next_attempt_at");