ALTER TABLE "orders" ADD COLUMN "delivery_fee_rule" text;--> statement-breakpoint
GRANT SELECT (delivery_fee_rule) ON public.orders TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.orders.delivery_fee_rule IS 'Which of the shop''s delivery rules the AI used for delivery_fee (e.g. "Outside the valley"); empty when the fee was not picked from the rules.';
