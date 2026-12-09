CREATE TABLE "catalog_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"kind" text DEFAULT 'google_sheets' NOT NULL,
	"account" text,
	"credentials_encrypted" text NOT NULL,
	"external_id" text,
	"title" text,
	"tab" text,
	"write_orders" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"source_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"counts" jsonb DEFAULT '{"added":0,"updated":0,"unchanged":0,"hidden":0,"photos":0}'::jsonb NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "source_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "sync_state" jsonb;--> statement-breakpoint
ALTER TABLE "catalog_sources" ADD CONSTRAINT "catalog_sources_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_sync_runs" ADD CONSTRAINT "catalog_sync_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_sync_runs" ADD CONSTRAINT "catalog_sync_runs_source_id_catalog_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."catalog_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_sources_shop_idx" ON "catalog_sources" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "catalog_sync_runs_source_idx" ON "catalog_sync_runs" USING btree ("source_id","started_at");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_source_id_catalog_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."catalog_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_source_external_idx" ON "products" USING btree ("source_id","external_id");--> statement-breakpoint
SELECT harbor_scope_to_shop('catalog_sources');--> statement-breakpoint
SELECT harbor_scope_to_shop('catalog_sync_runs');--> statement-breakpoint
COMMENT ON COLUMN public.products.source_id IS 'Set when the product is synced from the shop''s Google Sheet or store; it is changed there, not here';--> statement-breakpoint
COMMENT ON COLUMN public.products.external_id IS 'The product''s key in its sheet or store';--> statement-breakpoint
COMMENT ON COLUMN public.products.sync_state IS 'Internal: what the last sync saw';--> statement-breakpoint
COMMENT ON COLUMN public.product_variants.external_id IS 'The variant''s key in its sheet or store (SKU or label)';
