CREATE TABLE "chat_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid NOT NULL,
	"covers_until" timestamp with time zone NOT NULL,
	"flagged" boolean DEFAULT false NOT NULL,
	"score" integer,
	"summary" text DEFAULT '' NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verdict" text,
	"verdict_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_reviews" ADD CONSTRAINT "chat_reviews_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reviews" ADD CONSTRAINT "chat_reviews_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_reviews_conversation_idx" ON "chat_reviews" USING btree ("conversation_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chat_reviews_open_idx" ON "chat_reviews" USING btree ("shop_id","created_at" DESC NULLS LAST) WHERE "chat_reviews"."flagged" and "chat_reviews"."verdict" is null;