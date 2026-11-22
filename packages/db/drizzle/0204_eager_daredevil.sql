ALTER TABLE "conversations" ADD COLUMN "visitor_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "visitor_page" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "visitor_emailed_at" timestamp with time zone;