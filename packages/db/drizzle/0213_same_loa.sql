ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'target';--> statement-breakpoint
ALTER TABLE "targets" ADD COLUMN "behind_alert_at" timestamp with time zone;