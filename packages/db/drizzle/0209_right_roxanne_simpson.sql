ALTER TABLE "social_comments" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN "reply" text;--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN "replied_at" timestamp with time zone;