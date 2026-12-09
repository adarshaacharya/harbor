CREATE TABLE "missed_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"query" text NOT NULL,
	"conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "missed_searches" ADD CONSTRAINT "missed_searches_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "missed_searches" ADD CONSTRAINT "missed_searches_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "missed_searches_created_idx" ON "missed_searches" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('missed_searches');--> statement-breakpoint
GRANT SELECT ON public.missed_searches TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.missed_searches;--> statement-breakpoint
CREATE POLICY analyst_read ON public.missed_searches FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.missed_searches IS 'What customers asked for that the product search found nothing for: query (lower case), conversation_id, created_at. Demand the catalogue does not meet yet.';
