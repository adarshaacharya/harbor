CREATE TABLE "price_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"list_price" numeric(12, 2) NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"round" integer NOT NULL,
	"asked" numeric(12, 2),
	"final" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "cost_price" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "price_offers" ADD CONSTRAINT "price_offers_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_offers" ADD CONSTRAINT "price_offers_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_offers" ADD CONSTRAINT "price_offers_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_offers_conversation_idx" ON "price_offers" USING btree ("conversation_id","variant_id");--> statement-breakpoint
SELECT harbor_scope_to_shop('price_offers');--> statement-breakpoint
GRANT SELECT (id, shop_id, conversation_id, variant_id, list_price, price, round, asked, final, expires_at, created_at) ON public.price_offers TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.price_offers;--> statement-breakpoint
CREATE POLICY analyst_read ON public.price_offers FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.price_offers IS 'Prices the AI tried while a customer bargained, one row per try: list_price = catalogue price then, price = the price for one it offered, round = 1, 2, 3 for approved offers on that item in that chat and 0 for a price the shop refused as too low, asked = the customer''s own counter-offer, final = it reached the shop''s lowest. An order in the same chat uses the latest approved offer before expires_at.'--> statement-breakpoint
COMMENT ON COLUMN public.product_variants.cost_price IS 'What the shop paid for one (optional). Used for margins and as the bargaining floor; never shown to customers.';
