CREATE TABLE "telegram_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"chat_id" text NOT NULL,
	"title" text NOT NULL,
	"username" text,
	"can_post" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "posts" RENAME COLUMN "inbox_ids" TO "account_ids";--> statement-breakpoint
ALTER TABLE "telegram_channels" ADD CONSTRAINT "telegram_channels_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_channels_chat_uq" ON "telegram_channels" USING btree ("shop_id","chat_id");--> statement-breakpoint
-- Each result names the account it went to, not the inbox.
UPDATE "posts" SET "results" = (
  SELECT coalesce(jsonb_agg(CASE WHEN r ? 'inboxId' THEN (r - 'inboxId') || jsonb_build_object('accountId', r->'inboxId') ELSE r END), '[]'::jsonb)
  FROM jsonb_array_elements("results") r
) WHERE EXISTS (SELECT 1 FROM jsonb_array_elements("results") r WHERE r ? 'inboxId');--> statement-breakpoint
SELECT harbor_scope_to_shop('telegram_channels');
