ALTER TABLE "ai_usage" ADD COLUMN "channel" text;--> statement-breakpoint
-- Old rows: the channel of the chat they were made in, where the chat is still there.
UPDATE "ai_usage" u SET "channel" = i."channel"::text
FROM "conversations" c JOIN "inboxes" i ON i."id" = c."inbox_id"
WHERE u."conversation_id" = c."id" AND u."channel" IS NULL;--> statement-breakpoint
-- The owner's test chats and practice runs, which have no chat of their own.
UPDATE "ai_usage" SET "channel" = 'test'
WHERE "channel" IS NULL AND "conversation_id" IS NULL
  AND "agent" IN ('sales-draft', 'copilot.practice', 'copilot.practice-judge');--> statement-breakpoint
COMMENT ON COLUMN public.ai_usage.channel IS 'Where a customer-chat call happened: whatsapp, instagram, messenger, email, widget (website chat) or test (the owner''s test chats); empty for work outside customer chats.';
