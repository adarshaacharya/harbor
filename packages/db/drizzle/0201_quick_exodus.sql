CREATE TABLE "discount_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"value" numeric(12, 2) NOT NULL,
	"min_order" numeric(12, 2) DEFAULT 0 NOT NULL,
	"max_uses" integer,
	"per_customer" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid,
	"ends_at" timestamp with time zone,
	"enabled" boolean DEFAULT true NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount_code" text;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "discount_codes_shop_code_uq" ON "discount_codes" USING btree ("shop_id","code");--> statement-breakpoint
SELECT harbor_scope_to_shop('discount_codes');--> statement-breakpoint
GRANT SELECT ON public.discount_codes TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.discount_codes;--> statement-breakpoint
CREATE POLICY analyst_read ON public.discount_codes FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.discount_codes IS 'The shop''s own discount codes (code in upper case): kind percent or amount and its value, min_order on the items total, max_uses in all, per_customer, contact_id when only one customer may use it, ends_at, enabled, and the owner''s note. Uses are orders whose discount_code matches and that are not cancelled.';--> statement-breakpoint
COMMENT ON COLUMN public.orders.discount IS 'Taken off the items by the shop''s discount code (discount_code); total = subtotal - discount + delivery_fee.';
