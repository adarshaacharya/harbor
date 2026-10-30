ALTER TABLE "orders" ADD COLUMN "courier" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tracking_number" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tracking_url" text;--> statement-breakpoint
COMMENT ON COLUMN public.orders.courier IS 'Who delivers a shipped order, in the shop''s words';--> statement-breakpoint
COMMENT ON COLUMN public.orders.tracking_number IS 'The courier''s tracking number for a shipped order';--> statement-breakpoint
COMMENT ON COLUMN public.orders.tracking_url IS 'The courier''s tracking page for this parcel';
