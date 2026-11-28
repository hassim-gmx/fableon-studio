CREATE TABLE "lesson" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"check" text NOT NULL,
	"text" text NOT NULL,
	"source" text NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	"last_shot_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson" ADD CONSTRAINT "lesson_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_unique_idx" ON "lesson" USING btree ("project_id","subject","check","text");--> statement-breakpoint
CREATE INDEX "lesson_subject_idx" ON "lesson" USING btree ("project_id","subject","hits");--> statement-breakpoint
-- Tenant isolation, as for every tenant table (0001).
ALTER TABLE "lesson" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "lesson";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "lesson" AS PERMISSIVE FOR ALL TO storyforge_app USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "lesson" TO storyforge_app;
