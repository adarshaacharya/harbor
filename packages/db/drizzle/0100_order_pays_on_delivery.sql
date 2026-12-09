ALTER TABLE "orders" ADD COLUMN "pays_on_delivery" boolean;--> statement-breakpoint
GRANT SELECT (pays_on_delivery) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.pays_on_delivery IS 'True when the customer pays as it arrives (cash on delivery), false when they pay first (online, transfer); empty when not known. Set from the customer''s words when the order is placed, and false once paid online.';
