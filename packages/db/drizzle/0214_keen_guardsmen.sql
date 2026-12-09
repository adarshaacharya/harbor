ALTER TABLE "orders" ADD COLUMN "tax" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_included" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "tax" jsonb;--> statement-breakpoint
GRANT SELECT (tax, tax_included) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.tax IS 'The shop''s sales tax on the items after discount; inside the total when tax_included, else added to it (total = subtotal - discount + tax + delivery_fee).';
