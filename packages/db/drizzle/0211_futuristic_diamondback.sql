CREATE TABLE "targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"measure" text NOT NULL,
	"goal" numeric(14, 2) NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "targets" ADD CONSTRAINT "targets_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('targets');--> statement-breakpoint
GRANT SELECT ON public.targets TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.targets;--> statement-breakpoint
CREATE POLICY analyst_read ON public.targets FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.targets IS 'Numbers the shop wants to reach by a date: measure is sales (sum of order totals in the shop currency), orders (count) or winback (customers ordering again after 90+ days without an order), goal, starts_at to ends_at; stopped_at when the owner stopped it. Progress counts orders not cancelled placed in that window.';
