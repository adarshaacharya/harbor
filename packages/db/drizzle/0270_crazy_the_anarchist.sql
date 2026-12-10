ALTER TABLE "social_comments" DROP CONSTRAINT IF EXISTS "social_comments_rule_id_comment_rules_id_fk";--> statement-breakpoint
ALTER TABLE "social_comments" DROP COLUMN "rule_id";--> statement-breakpoint
ALTER TABLE "comment_rules" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "comment_rules" CASCADE;--> statement-breakpoint
-- Comments follow the shop's Comments skill now; old versions of rules have nothing to restore into.
DELETE FROM "revisions" WHERE "kind" = 'comment_rule';
