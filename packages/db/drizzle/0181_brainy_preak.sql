CREATE TABLE "consent_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"contact_id" uuid NOT NULL,
	"opted_out" boolean NOT NULL,
	"by" text NOT NULL,
	"user_id" text,
	"how" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consent_log" ADD CONSTRAINT "consent_log_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_log" ADD CONSTRAINT "consent_log_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_log" ADD CONSTRAINT "consent_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_log_created_idx" ON "consent_log" USING btree ("shop_id","created_at" DESC NULLS LAST);--> statement-breakpoint
SELECT harbor_scope_to_shop('consent_log');--> statement-breakpoint
GRANT SELECT ON public.consent_log TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.consent_log;--> statement-breakpoint
CREATE POLICY analyst_read ON public.consent_log FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.consent_log IS 'Every change to whether a customer gets broadcasts: contact_id, opted_out (true: stopped, false: back in), by (customer or team), user_id (the teammate), how, created_at. contacts.opted_out_at is the current state.';
