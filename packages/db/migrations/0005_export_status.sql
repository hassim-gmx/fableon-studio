ALTER TABLE "export" ADD COLUMN "status_note" text;--> statement-breakpoint
ALTER TABLE "export" ADD COLUMN "size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "export" ADD COLUMN "summary_json" jsonb;