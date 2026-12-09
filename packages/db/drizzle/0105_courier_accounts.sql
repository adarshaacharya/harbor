CREATE TABLE "courier_accounts" (
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"courier" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"test_mode" boolean DEFAULT true NOT NULL,
	"credentials_encrypted" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_accounts_shop_id_courier_pk" PRIMARY KEY("shop_id","courier")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "courier_plug" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "courier_status" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "courier_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "courier_accounts" ADD CONSTRAINT "courier_accounts_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('courier_accounts');--> statement-breakpoint
GRANT SELECT (courier_plug, courier_status, courier_checked_at) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.courier_plug IS 'The courier the app booked this delivery with (e.g. pathao, steadfast, ncm); null when the courier was typed in by hand.';--> statement-breakpoint
COMMENT ON COLUMN public.orders.courier_status IS 'The booked courier''s latest status in its own words (e.g. In Transit, Delivered, Returned).';--> statement-breakpoint
COMMENT ON COLUMN public.orders.courier_checked_at IS 'When the app last asked the courier for this delivery''s status.';
