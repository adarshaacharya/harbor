ALTER TABLE "ai_settings" ADD COLUMN "tests_after_edits" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "tests_after_edits_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "tests_run_cost_usd" double precision;