ALTER TABLE "orders" ADD COLUMN "unsure_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN "orders"."unsure_fields" IS 'Delivery details (customerName, phone, address, city) the AI marked as guessed or unclear when it placed the order; the team checks them.';
