ALTER TYPE "public"."payment_status" ADD VALUE IF NOT EXISTS 'partial' BEFORE 'paid';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "amount_paid" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "advance" jsonb;