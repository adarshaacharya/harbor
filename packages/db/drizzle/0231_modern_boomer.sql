ALTER TABLE "order_events" ADD COLUMN "asked" text;--> statement-breakpoint
COMMENT ON COLUMN public.order_events.asked IS 'What the shop said just before the customer''s quote, which it answers: usually the order recap they agreed to.';
