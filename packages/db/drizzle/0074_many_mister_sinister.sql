ALTER TABLE "orders" ADD COLUMN "external_order_id" text;--> statement-breakpoint
COMMENT ON COLUMN public.orders.external_order_id IS 'The order''s id in the shop''s WooCommerce store, once a confirmed chat order was sent there';
