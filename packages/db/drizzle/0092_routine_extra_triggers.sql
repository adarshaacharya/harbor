ALTER TABLE "routines" ADD COLUMN "extra_triggers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN public.routines.extra_triggers IS 'More times an Autopilot job runs beside trigger, each firing on its own (daily, weekly, hourly or once).';
