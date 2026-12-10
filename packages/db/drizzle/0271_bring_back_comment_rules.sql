CREATE TABLE "comment_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"channel" text,
	"post_id" text,
	"post_caption" text,
	"post_image" text,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"meaning" text,
	"reply_mode" text DEFAULT 'template' NOT NULL,
	"route" text DEFAULT 'reply' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"product_id" uuid,
	"public_reply" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN "rule_id" uuid;--> statement-breakpoint
ALTER TABLE "comment_rules" ADD CONSTRAINT "comment_rules_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_rules" ADD CONSTRAINT "comment_rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_rule_id_comment_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."comment_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Comment rules came back (the Comments skill was undone): shop walls, the meaning note, and version history again.
SELECT harbor_scope_to_shop('comment_rules');--> statement-breakpoint
COMMENT ON COLUMN "comment_rules"."meaning" IS 'Comments the rule is for, in the owner''s words ("ask the price or how to buy"), judged by the Decisions model besides the keywords.';--> statement-breakpoint
CREATE TRIGGER comment_rules_keep_revision AFTER INSERT OR UPDATE OR DELETE ON comment_rules
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('comment_rule', 'id');
