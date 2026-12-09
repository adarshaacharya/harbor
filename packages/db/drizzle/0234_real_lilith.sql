ALTER TABLE "orders" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "orders_tags_idx" ON "orders" USING gin ("tags");--> statement-breakpoint
COMMENT ON COLUMN "orders"."tags" IS 'The team''s own short tags on an order, as typed (e.g. gift wrap, fragile, VIP); the AI adds them when the shop''s rules say. Free text, not the customer labels table.';
--> statement-breakpoint
GRANT SELECT (tags, deposit) ON public.orders TO harbor_analyst;
