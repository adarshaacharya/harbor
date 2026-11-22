ALTER TABLE "test_chats" ADD COLUMN "agent_key" text;--> statement-breakpoint
COMMENT ON COLUMN "test_chats"."agent_key" IS 'The customer agent this test is answered as (agents.key); empty for the sales agent.';
