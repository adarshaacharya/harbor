CREATE TABLE "meta_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"webhook_key" text NOT NULL,
	"verify_token" text NOT NULL,
	"app_secret_encrypted" text,
	"secret_hint" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meta_apps" ADD CONSTRAINT "meta_apps_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meta_apps_shop_uq" ON "meta_apps" USING btree ("shop_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_apps_webhook_key_uq" ON "meta_apps" USING btree ("webhook_key");--> statement-breakpoint
SELECT harbor_scope_to_shop('meta_apps');--> statement-breakpoint
COMMENT ON TABLE "meta_apps" IS 'Each shop''s Meta app for WhatsApp, Messenger and Instagram: its webhook address key and secret. Not for reports; no analyst access.';
