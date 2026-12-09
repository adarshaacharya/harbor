ALTER TABLE "orders" ADD COLUMN "invoice_token" text;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_invoice_token_unique" UNIQUE("invoice_token");--> statement-breakpoint
GRANT SELECT (discount, discount_code) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.discount_code IS 'The shop''s discount code used on the order (discount_codes.code); discount is what it took off.';--> statement-breakpoint
COMMENT ON COLUMN public.orders.invoice_token IS 'Secret: the private invoice link''s token. Not readable by the analyst role.';
