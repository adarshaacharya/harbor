ALTER TABLE "discount_codes" ADD COLUMN "referrer_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "referral" jsonb;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_referrer_id_contacts_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;