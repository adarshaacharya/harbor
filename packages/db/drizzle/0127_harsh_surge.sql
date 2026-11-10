ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'job';--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "chat_id" text;