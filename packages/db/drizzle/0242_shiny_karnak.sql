ALTER TABLE "test_chat_runs" ADD COLUMN "why" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "test_chats" ADD COLUMN "source" text DEFAULT 'own' NOT NULL;--> statement-breakpoint
ALTER TABLE "test_chats" ADD COLUMN "safety" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "test_chats" SET "source" = 'chat' WHERE "conversation_id" IS NOT NULL;
