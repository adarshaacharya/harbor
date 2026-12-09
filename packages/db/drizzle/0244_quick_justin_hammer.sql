CREATE TABLE "product_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid,
	"agent_key" text DEFAULT 'sales' NOT NULL,
	"query" text NOT NULL,
	"must_haves" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"funnel" jsonb NOT NULL,
	"shown_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"missed" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "embedding" vector;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "embedded_text" text;--> statement-breakpoint
ALTER TABLE "product_searches" ADD CONSTRAINT "product_searches_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_searches" ADD CONSTRAINT "product_searches_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_searches_created_idx" ON "product_searches" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('product_searches');--> statement-breakpoint
GRANT SELECT ON public.product_searches TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.product_searches;--> statement-breakpoint
CREATE POLICY analyst_read ON public.product_searches FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.product_searches IS 'Each product search the AI made in a chat (Discovery): query (what the customer wanted, in words), must_haves (max_price, min_price, options like Size/Colour, category, in_stock, never broken), funnel (active products, matched the words or meaning, fit every must-have, shown), shown_ids (products.id shown, in order), missed (when nothing fit, the must-have that emptied it), conversation_id and agent_key. An order in the same conversation after created_at followed the search.';
