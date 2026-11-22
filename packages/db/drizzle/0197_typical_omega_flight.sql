ALTER TABLE "agents" ADD COLUMN "never_rules" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN "agents"."never_rules" IS 'Customer agents: what the agent must never say or do, in the owner''s words; the reply guard checks every reply against them.';
