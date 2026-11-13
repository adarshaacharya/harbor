ALTER TABLE "orders" ADD COLUMN "courier_booking_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN "orders"."courier_booking_at" IS 'When a courier booking started (set before the courier is called). Set while the order is still confirmed (not sent) means the booking did not finish and the courier may already have the parcel.';
