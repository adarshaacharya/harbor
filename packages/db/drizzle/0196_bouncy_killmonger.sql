ALTER TABLE "agents" ADD COLUMN "builder_chat" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN "agents"."builder_chat" IS 'The owner''s chat with the Agent Architect that built this agent (AI SDK UI messages).';
