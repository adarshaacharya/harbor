ALTER TABLE "conversations" ADD COLUMN "buying" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "buying_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN public.conversations.buying IS 'How close the customer is to buying, from their latest message: browsing, interested or ready';
