ALTER TYPE "public"."order_event_kind" ADD VALUE IF NOT EXISTS 'returned';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "returned_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN public.orders.returned_at IS 'When the parcel came back undelivered; empty when it did not. A cash-on-delivery order (pays_on_delivery) with returned_at set is a failed COD order (RTO): the shop paid delivery both ways and sold nothing.';
