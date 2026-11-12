ALTER TYPE "public"."order_event_kind" ADD VALUE IF NOT EXISTS 'customer_confirmed';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "customer_confirmed_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN public.orders.customer_confirmed_at IS 'When the customer confirmed the delivery details in chat (address, phone, that they still want it); empty when they have not. For cash on delivery, an unconfirmed order is more likely to come back (see returned_at).';
