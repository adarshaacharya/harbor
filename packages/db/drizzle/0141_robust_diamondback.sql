ALTER TYPE "public"."order_event_kind" ADD VALUE IF NOT EXISTS 'attempt_failed';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "courier_stage" text;