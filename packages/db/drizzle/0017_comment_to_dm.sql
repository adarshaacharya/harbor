CREATE TABLE "comment_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"channel" text,
	"post_id" text,
	"post_caption" text,
	"post_image" text,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"reply_mode" text DEFAULT 'template' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"product_id" uuid,
	"public_reply" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" text NOT NULL,
	"account_id" text NOT NULL,
	"comment_id" text NOT NULL,
	"post_id" text NOT NULL,
	"parent_id" text,
	"from_id" text NOT NULL,
	"from_name" text,
	"text" text NOT NULL,
	"rule_id" uuid,
	"dm_status" text NOT NULL,
	"dm_error" text,
	"conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comment_rules" ADD CONSTRAINT "comment_rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_rule_id_comment_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."comment_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_comments_comment_uq" ON "social_comments" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "social_comments_created_idx" ON "social_comments" USING btree ("created_at" DESC NULLS LAST);