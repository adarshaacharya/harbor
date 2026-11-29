ALTER TABLE "knowledge_sources" ADD COLUMN "ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "playbooks" ADD COLUMN "ends_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN "knowledge_sources"."ends_at" IS 'When this entry stops applying: the start of the day after the owner''s "until" day, in the shop''s timezone. Past it the AI no longer reads it (ended, not deleted). Null for always.';--> statement-breakpoint
COMMENT ON COLUMN "playbooks"."ends_at" IS 'When this skill stops applying: the start of the day after the owner''s "until" day, in the shop''s timezone. Past it no agent loads it (ended, not deleted). Null for always.';
