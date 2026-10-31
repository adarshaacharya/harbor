ALTER TABLE "messages" ADD COLUMN "agent_key" text;--> statement-breakpoint
UPDATE "messages" SET "agent_key" = 'sales' WHERE "sender_type" = 'ai' AND NOT "is_private";--> statement-breakpoint
COMMENT ON COLUMN public.messages.agent_key IS 'For an AI message (sender_type ai): which agent wrote it (agents.key, e.g. sales).';
