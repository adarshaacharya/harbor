ALTER TABLE "products" ADD COLUMN "rating" double precision;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "rating_count" integer;--> statement-breakpoint
COMMENT ON COLUMN public.products.rating IS 'Average review rating 0 to 5 from the online store (WooCommerce); rating_count is how many reviews';
