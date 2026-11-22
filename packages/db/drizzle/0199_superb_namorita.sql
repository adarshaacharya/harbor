ALTER TABLE "test_chats" ADD COLUMN "persona" text;--> statement-breakpoint
COMMENT ON COLUMN "test_chats"."persona" IS 'How the simulated customer behaves over a few turns; empty for a single-message test.';
