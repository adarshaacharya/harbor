CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"contact" text,
	"lead_days" integer,
	"payment_terms" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_uq" ON "suppliers" USING btree ("shop_id","name");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('suppliers');--> statement-breakpoint
GRANT SELECT (shop_id, id, name, contact, lead_days, payment_terms, notes, created_at, updated_at) ON public.suppliers TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.suppliers;--> statement-breakpoint
CREATE POLICY analyst_read ON public.suppliers FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.suppliers IS 'Who the shop buys its products from: name, contact (phone, WhatsApp or email), lead_days (days from ordering to arrival), payment_terms (in the owner''s words), notes. products.supplier_id names a product''s supplier.';
