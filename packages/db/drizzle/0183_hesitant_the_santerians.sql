CREATE TABLE "competitor_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"site" text NOT NULL,
	"products" jsonb NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competitor_snapshots" ADD CONSTRAINT "competitor_snapshots_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competitor_snapshots_site_uq" ON "competitor_snapshots" USING btree ("shop_id","site");--> statement-breakpoint
SELECT harbor_scope_to_shop('competitor_snapshots');--> statement-breakpoint
GRANT SELECT ON public.competitor_snapshots TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.competitor_snapshots;--> statement-breakpoint
CREATE POLICY analyst_read ON public.competitor_snapshots FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.competitor_snapshots IS 'The last look at each competitor site the shop watches: site (origin), products (name, price, in_stock, url), seen_at.';
