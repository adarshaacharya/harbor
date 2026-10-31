ALTER TABLE "playbooks" ADD COLUMN "agents" text[] DEFAULT '{sales}'::text[] NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN public.playbooks.agents IS 'Which agents use this skill: sales (talks to customers), assistant (helps the owner and runs Autopilot jobs). One library, attached per agent.';
