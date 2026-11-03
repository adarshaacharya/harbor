ALTER TABLE "goals" ADD COLUMN "below_price" numeric(12, 2);--> statement-breakpoint
COMMENT ON COLUMN public.goals.below_price IS 'For a price-drop request: the follow-up wakes when the variant''s price falls below this (the price the customer saw).';
