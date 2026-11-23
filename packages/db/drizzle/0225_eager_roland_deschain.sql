ALTER TYPE "public"."order_event_kind" ADD VALUE IF NOT EXISTS 'pay_by';--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "statement_token" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_statement_token_unique" UNIQUE("statement_token");