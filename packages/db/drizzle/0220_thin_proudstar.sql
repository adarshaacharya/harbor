CREATE TABLE "sale_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"code" text,
	"ends_at" timestamp with time zone,
	"opens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sale_pages" ADD CONSTRAINT "sale_pages_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_pages_slug_uq" ON "sale_pages" USING btree ("shop_id","slug");--> statement-breakpoint
SELECT harbor_scope_to_shop('sale_pages');--> statement-breakpoint
GRANT SELECT ON public.sale_pages TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.sale_pages;--> statement-breakpoint
CREATE POLICY analyst_read ON public.sale_pages FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.sale_pages IS 'Sale pages at /s/<shop>/sale/<slug>: a title, intro, the products shown (product_ids, products.id in order), an optional discount code (discount_codes.code) shown on the page, ends_at after which it says the sale has ended, and opens (visits, bots not counted). Orders with that discount code (orders.discount_code) are the page''s sales.';
