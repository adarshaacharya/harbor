CREATE TABLE "site_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"visitor_id" text NOT NULL,
	"source" text NOT NULL,
	"order_ref" text NOT NULL,
	"total" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"visitor_id" text NOT NULL,
	"day" date NOT NULL,
	"pages" integer DEFAULT 1 NOT NULL,
	"cart" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_purchases" ADD CONSTRAINT "site_purchases_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_purchases_order_uq" ON "site_purchases" USING btree ("shop_id","source","order_ref");--> statement-breakpoint
CREATE INDEX "site_purchases_created_idx" ON "site_purchases" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "site_visits_visitor_day_uq" ON "site_visits" USING btree ("shop_id","visitor_id","day");--> statement-breakpoint
SELECT harbor_scope_to_shop('site_visits');--> statement-breakpoint
SELECT harbor_scope_to_shop('site_purchases');
