ALTER TABLE "routine_runs" ADD COLUMN "rating" text;--> statement-breakpoint
ALTER TABLE "routine_runs" ADD COLUMN "stop_requested_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN public.routine_runs.rating IS 'The owner''s thumbs up or down on this Autopilot run: up or down.';
