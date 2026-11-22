ALTER TABLE "returns" ADD COLUMN "exchange_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "returns" ADD COLUMN "held_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_exchange_variant_id_product_variants_id_fk" FOREIGN KEY ("exchange_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
COMMENT ON COLUMN "returns"."exchange_variant_id" IS 'For an exchange: the product option the customer wants instead.';--> statement-breakpoint
COMMENT ON COLUMN "returns"."held_quantity" IS 'Units of exchange_variant_id held off stock while the item comes back; 0 when nothing is held.';
