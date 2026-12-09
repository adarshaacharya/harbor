CREATE TABLE "customer_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"options" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_fields" ADD CONSTRAINT "customer_fields_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_fields_name_uq" ON "customer_fields" USING btree ("shop_id","name");--> statement-breakpoint
SELECT harbor_scope_to_shop('customer_fields');--> statement-breakpoint
GRANT SELECT (shop_id, id, name, description, options, created_at, updated_at) ON public.customer_fields TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.customer_fields;--> statement-breakpoint
CREATE POLICY analyst_read ON public.customer_fields FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.customer_fields IS 'The shop''s own customer fields (e.g. skin type, wedding date): name, description of what the AI looks for, options (allowed values, empty for any text). A customer''s values are in contacts.attributes->''fields'', keyed by this table''s id.';
