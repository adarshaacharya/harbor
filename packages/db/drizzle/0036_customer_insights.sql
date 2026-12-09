CREATE TABLE "customer_insights" (
	"contact_id" uuid PRIMARY KEY NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"stage" text NOT NULL,
	"vip" boolean DEFAULT false NOT NULL,
	"spend_percentile" real,
	"orders" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"total_spent" numeric(14, 2) DEFAULT 0 NOT NULL,
	"average_order" numeric(14, 2) DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"first_order_at" timestamp with time zone,
	"last_order_at" timestamp with time zone,
	"order_dates" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	"rhythm" text DEFAULT 'none' NOT NULL,
	"gap_days" real,
	"next_due_at" timestamp with time zone,
	"top_products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cod_share" real,
	"busy_months" integer[] DEFAULT '{}' NOT NULL,
	"messages" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "segment_rules" jsonb;--> statement-breakpoint
ALTER TABLE "customer_insights" ADD CONSTRAINT "customer_insights_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_insights" ADD CONSTRAINT "customer_insights_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_insights_stage_idx" ON "customer_insights" USING btree ("shop_id","stage");--> statement-breakpoint
CREATE INDEX "customer_insights_due_idx" ON "customer_insights" USING btree ("next_due_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('customer_insights');
