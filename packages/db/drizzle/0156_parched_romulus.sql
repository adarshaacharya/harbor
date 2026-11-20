ALTER TABLE "order_events" ADD COLUMN "amount" numeric(12, 2);--> statement-breakpoint
COMMENT ON COLUMN public.order_events.amount IS 'Money received on a paid event, in the order''s currency (an advance or the rest); null on other events.';
