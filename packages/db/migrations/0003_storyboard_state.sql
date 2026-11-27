ALTER TABLE "scene" ADD COLUMN "board_status" "item_status" DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "scene" ADD COLUMN "board_note" text;--> statement-breakpoint
ALTER TABLE "shot" ADD COLUMN "current_panel_version_id" uuid;