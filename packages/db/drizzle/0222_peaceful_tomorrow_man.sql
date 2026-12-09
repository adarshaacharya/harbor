ALTER TABLE "product_variants" ADD COLUMN "compare_at_price" numeric(12, 2);--> statement-breakpoint
GRANT SELECT (compare_at_price) ON public.product_variants TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.product_variants.compare_at_price IS 'The price before a sale ("was"), shown struck through beside price; null when the option is not on sale. Always above price when set.';
