ALTER TABLE "products" ADD COLUMN "option_names" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
GRANT SELECT (option_names) ON public.products TO omni_analyst;
