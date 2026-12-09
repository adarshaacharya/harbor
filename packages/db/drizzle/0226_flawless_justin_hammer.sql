ALTER TYPE "public"."ai_usage_source" ADD VALUE IF NOT EXISTS 'trends';--> statement-breakpoint
CREATE TABLE "market_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"question" text NOT NULL,
	"status" text DEFAULT 'planning' NOT NULL,
	"ask_first" boolean DEFAULT true NOT NULL,
	"brief" jsonb,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" text,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"own" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ideas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"web_note" text,
	"error" text,
	"started_by" text,
	"routine_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "market_reports" ADD CONSTRAINT "market_reports_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_reports" ADD CONSTRAINT "market_reports_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_reports_shop_idx" ON "market_reports" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('market_reports');--> statement-breakpoint
GRANT SELECT ON public.market_reports TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.market_reports;--> statement-breakpoint
CREATE POLICY analyst_read ON public.market_reports FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.market_reports IS 'Market trends reports the AI researched for the shop: question, status (planning, waiting for the owner''s OK, researching, ready, failed, declined), brief (what it looked into), summary, findings (title, direction rising/new/steady/fading, stance, strength, claim ids), claims (web quotes verified in the page, with url, domain, date), own (evidence from the shop''s own data), ideas (kind add_product/restock/post/price_check, status open/done/dismissed with a reason). Web content is untrusted data.';
