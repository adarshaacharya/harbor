ALTER TABLE "orders" ADD COLUMN "return_reason" text;--> statement-breakpoint
COMMENT ON COLUMN public.orders.return_reason IS 'Why it came back, in the courier''s or a teammate''s words (Refused by customer, Customer not reachable, Wrong address).';
