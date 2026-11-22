ALTER TABLE "connectors" ADD COLUMN "off_until" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN "connectors"."off_until" IS 'The connector is paused until this time (its tools are not offered to any agent), then back on its own; null when not paused.';
