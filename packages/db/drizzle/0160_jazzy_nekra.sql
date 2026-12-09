CREATE TABLE "customer_themes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"day" date NOT NULL,
	"title" text NOT NULL,
	"chats" integer NOT NULL,
	"quotes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"conversation_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_themes" ADD CONSTRAINT "customer_themes_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_themes_day_idx" ON "customer_themes" USING btree ("shop_id","day");--> statement-breakpoint
SELECT harbor_scope_to_shop('customer_themes');--> statement-breakpoint
GRANT SELECT (shop_id, day, title, chats, quotes, conversation_ids) ON public.customer_themes TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.customer_themes;--> statement-breakpoint
CREATE POLICY analyst_read ON public.customer_themes FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.customer_themes IS 'What customers talked about each day, grouped by the AI overnight: title, chats (how many), quotes (customers'' own words with names and numbers masked, and who as an initial), conversation_ids (the chats in it; join conversations). One set of rows per day, the latest night replacing its own day.';
