ALTER TABLE "comment_rules" ADD COLUMN "meaning" text;--> statement-breakpoint
COMMENT ON COLUMN "comment_rules"."meaning" IS 'Comments the rule is for, in the owner''s words ("ask the price or how to buy"), judged by the Decisions model besides the keywords.';
