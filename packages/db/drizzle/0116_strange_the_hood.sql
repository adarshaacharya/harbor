CREATE TABLE "change_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"batch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid,
	"product_id" uuid,
	"field" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"shown" jsonb NOT NULL,
	"user_id" text,
	"via" text NOT NULL,
	"undone_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_log_batch_idx" ON "change_log" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "change_log_product_idx" ON "change_log" USING btree ("product_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('change_log');--> statement-breakpoint
GRANT SELECT (id, shop_id, batch_id, kind, target_id, product_id, field, before, after, shown, user_id, via, undone_by, created_at) ON public.change_log TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.change_log;--> statement-breakpoint
CREATE POLICY analyst_read ON public.change_log FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.change_log IS 'Changes to prices, stock, product details and the shop page in the last 7 days, by the owner or team (via app) or through the AI in Ask (via ask), so they can be undone. One approval or one save is one batch_id. kind: variant (target_id is product_variants.id), product (products.id) or shop_page. field is the column changed; before and after are its values; shown is how the owner reads it ({name, option, field, from, to}). via undo rows put an earlier batch back; undone_by is set on rows that are undone. user_id is users.id.';
