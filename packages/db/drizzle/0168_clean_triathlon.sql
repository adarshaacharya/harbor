ALTER TABLE "products" ADD COLUMN "booking_questions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
GRANT SELECT (booking_questions) ON public.products TO harbor_analyst;
