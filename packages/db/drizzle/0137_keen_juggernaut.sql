ALTER TABLE "messages" ADD COLUMN "sent_parts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN "messages"."sent_parts" IS 'How many parts of an outgoing message (each photo, then the text) the channel already took; a retried send skips them.';
