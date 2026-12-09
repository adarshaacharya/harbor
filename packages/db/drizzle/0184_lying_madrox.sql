CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"spent_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" text NOT NULL,
	"category" text NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_spent_idx" ON "expenses" USING btree ("shop_id","spent_on");--> statement-breakpoint
SELECT harbor_scope_to_shop('expenses');--> statement-breakpoint
GRANT SELECT ON public.expenses TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.expenses;--> statement-breakpoint
CREATE POLICY analyst_read ON public.expenses FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.expenses IS 'What the shop spent outside its orders: spent_on (date), amount, currency, category (in the owner''s words, e.g. Packaging, Facebook ads, Rent), note, created_by (user or ai). Profit on the Money page = money received - fees - refunds - expenses.';
