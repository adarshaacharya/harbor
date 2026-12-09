ALTER TABLE "order_items" ADD COLUMN "preorder" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "preorder_days" integer;--> statement-breakpoint
GRANT SELECT (preorder_days) ON public.products TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.products.preorder_days IS 'Set when the product can be ordered beyond its stock (a pre-order), ready about this many days after; null: only what is in stock.';
