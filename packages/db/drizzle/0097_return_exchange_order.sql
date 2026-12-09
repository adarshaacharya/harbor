ALTER TABLE "returns" ADD COLUMN "exchange_order_id" uuid;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_exchange_order_id_orders_id_fk" FOREIGN KEY ("exchange_order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
GRANT SELECT (exchange_order_id) ON public.returns TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.returns.exchange_order_id IS 'For an exchange: the new order made for it (orders.id); the returned items'' value counts as paid on it.';
