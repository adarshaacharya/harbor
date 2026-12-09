CREATE TABLE "payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"source" text NOT NULL,
	"reference" text,
	"currency" text NOT NULL,
	"paid" numeric(12, 2) NOT NULL,
	"fees" numeric(12, 2) DEFAULT 0 NOT NULL,
	"orders_paid" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('payouts');--> statement-breakpoint
GRANT SELECT (id, shop_id, source, reference, currency, paid, fees, orders_paid, lines, created_at) ON public.payouts TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.payouts;--> statement-breakpoint
CREATE POLICY analyst_read ON public.payouts FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.payouts IS 'Payouts the shop received for its orders (a courier''s cash-on-delivery statement, a wallet''s settlement), applied after the owner''s yes. source = who paid (e.g. Pathao); reference = the statement''s id or date; paid = what reached the shop (collected minus fees); fees = what the payer kept; orders_paid = orders it marked paid; lines = each statement line with ref, amount, fee, order_number and status (paid, amount differs, already paid, no match).';
