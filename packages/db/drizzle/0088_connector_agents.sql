ALTER TABLE "connectors" ADD COLUMN "agents" text[] DEFAULT '{assistant}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "connectors" SET "agents" = CASE
  WHEN coalesce(("used_by"->>'assistant')::boolean, false) OR coalesce(("used_by"->>'automations')::boolean, false)
  THEN '{assistant}'::text[] ELSE '{}'::text[] END;--> statement-breakpoint
COMMENT ON COLUMN public.connectors.agents IS 'Which agents (agents.key) may use this connector''s tools; jobs only get tools on Auto. Never the sales agent.';
