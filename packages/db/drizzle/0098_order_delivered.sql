ALTER TYPE "public"."order_event_kind" ADD VALUE IF NOT EXISTS 'delivered';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
GRANT SELECT (delivered_at) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.delivered_at IS 'When the customer got the order (they said so in chat, or the courier did); empty when not known. Returns count days from here, else from fulfilled_at.';
