ALTER TABLE "assistant_chats" ADD COLUMN "agent_key" text DEFAULT 'assistant' NOT NULL;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "agent_key" text DEFAULT 'assistant' NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN public.routines.agent_key IS 'Done by: the key of the agent (agents.key) that runs this Autopilot job; assistant unless the owner picked one they made.';--> statement-breakpoint
COMMENT ON COLUMN public.assistant_chats.agent_key IS 'Which agent (agents.key) this chat is with.';
