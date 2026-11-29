ALTER TABLE "order_items" ADD COLUMN "unit_cost" numeric(12, 2);--> statement-breakpoint
COMMENT ON COLUMN public.order_items.unit_cost IS 'What one cost the shop when it was sold (the variant''s cost price then), for profit: (unit_price - unit_cost) * quantity. Null when no cost was set; leave those lines out of profit rather than counting them as free.';--> statement-breakpoint
-- Orders from before costs were kept per line take the cost price as it is now: the best estimate there is.
UPDATE "order_items" i SET "unit_cost" = v."cost_price"
FROM "product_variants" v
WHERE v."id" = i."variant_id" AND v."cost_price" IS NOT NULL;
