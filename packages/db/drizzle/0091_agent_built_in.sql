ALTER TABLE "agents" ADD COLUMN "built_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "agents" SET "built_in" = true WHERE "key" IN ('sales', 'assistant');--> statement-breakpoint
COMMENT ON COLUMN public.agents.built_in IS 'True for the agents the app makes (sales, assistant); false for ones the owner made.';
