CREATE TABLE "shop_page_clicks" (
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"link_id" uuid NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"last_click_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_page_clicks_shop_id_link_id_pk" PRIMARY KEY("shop_id","link_id")
);
--> statement-breakpoint
ALTER TABLE "shop_page_clicks" ADD CONSTRAINT "shop_page_clicks_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('shop_page_clicks');--> statement-breakpoint
GRANT SELECT ON public.shop_page_clicks TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.shop_page_clicks;--> statement-breakpoint
CREATE POLICY analyst_read ON public.shop_page_clicks FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.shop_page_clicks IS 'How often each link on the shop page (link-in-bio) was opened: link_id is the id of one of the links the owner put on the page; clicks is the total, last_click_at the latest open. Link previews and bots are not counted.';
