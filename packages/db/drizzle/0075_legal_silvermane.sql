CREATE TABLE "catalog_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"level" text DEFAULT 'info' NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"run_id" uuid,
	"order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_events" ADD CONSTRAINT "catalog_events_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_events" ADD CONSTRAINT "catalog_events_source_id_catalog_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."catalog_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_events" ADD CONSTRAINT "catalog_events_run_id_catalog_sync_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."catalog_sync_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_events" ADD CONSTRAINT "catalog_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_events_source_idx" ON "catalog_events" USING btree ("source_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('catalog_events');--> statement-breakpoint
COMMENT ON TABLE public.catalog_events IS 'Activity of the shop''s products source (Google Sheet or WooCommerce): syncs and what they changed, products updated by store webhooks, orders sent to the store, connection changes and failures';
