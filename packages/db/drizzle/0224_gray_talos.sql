ALTER TABLE "orders" ADD COLUMN "pay_by" date;--> statement-breakpoint
GRANT SELECT (pay_by) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.pay_by IS 'For an order sold on credit: the day the customer said they would pay by. Unpaid (total above amount_paid, payment_status not paid) after this day means overdue; null when no date was agreed.';
