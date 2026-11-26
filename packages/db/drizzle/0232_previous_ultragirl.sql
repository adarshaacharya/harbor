ALTER TABLE "products" ADD COLUMN "pairs_with" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN public.products.pairs_with IS 'Products the owner says go well with this one (ids of products), in their order: the AI suggests them.';
