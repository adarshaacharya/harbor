CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"product_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"conversation_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'booked' NOT NULL,
	"note" text,
	"by" text NOT NULL,
	"moved_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "duration_minutes" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_starts_idx" ON "bookings" USING btree ("shop_id","starts_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('bookings');--> statement-breakpoint
GRANT SELECT (shop_id, id, product_id, contact_id, conversation_id, starts_at, ends_at, status, note, by, moved_at, reminder_sent_at, created_at) ON public.bookings TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.bookings;--> statement-breakpoint
CREATE POLICY analyst_read ON public.bookings FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
GRANT SELECT (duration_minutes) ON public.products TO harbor_analyst;--> statement-breakpoint
COMMENT ON TABLE public.bookings IS 'Times customers booked for a service: product_id is the service (a product with duration_minutes), contact_id the customer, conversation_id their chat; starts_at and ends_at in UTC; status is booked, cancelled, done or no_show; by is ai or user (who made or last moved it); reminder_sent_at when the day-before reminder went.';--> statement-breakpoint
COMMENT ON COLUMN public.products.duration_minutes IS 'Set for a service customers book a time for: how long it takes, in minutes. Null for ordinary products.';
