-- Orders already paid have paid their whole total (0063 added amount_paid).
UPDATE orders SET amount_paid = total WHERE payment_status = 'paid';--> statement-breakpoint
COMMENT ON COLUMN public.orders.payment_status IS 'unpaid, partial (an advance or part paid, the rest due) or paid; cash on delivery stays unpaid until marked paid';--> statement-breakpoint
COMMENT ON COLUMN public.orders.amount_paid IS 'Paid so far; the amount still due is total - amount_paid';
