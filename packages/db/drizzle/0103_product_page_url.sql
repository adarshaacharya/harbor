ALTER TABLE "products" ADD COLUMN "page_url" text;--> statement-breakpoint
COMMENT ON COLUMN public.products.page_url IS 'The product''s page on the shop''s website (from a synced Shopify or WooCommerce store), where customers can buy it; null for products added by hand.';
