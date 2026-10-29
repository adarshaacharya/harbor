-- What tables and columns mean, read by the owner assistant's SQL tool (see analyst.ts), so its description of
-- the data lives with the data and new columns show up by themselves.
COMMENT ON TABLE public.orders IS 'Orders. Sales means orders that are not cancelled. total = subtotal + delivery_fee.';--> statement-breakpoint
COMMENT ON COLUMN public.orders.status IS 'pending (placed), confirmed, fulfilled (delivered) or cancelled';--> statement-breakpoint
COMMENT ON COLUMN public.orders.payment_status IS 'paid or unpaid; cash on delivery stays unpaid until marked paid';--> statement-breakpoint
COMMENT ON COLUMN public.orders.number IS 'The order number customers and the team use, e.g. 1004';--> statement-breakpoint
COMMENT ON COLUMN public.orders.created_by IS 'Who placed it: contact, user (teammate) or ai';--> statement-breakpoint
COMMENT ON TABLE public.order_items IS 'Lines of an order. Line value is unit_price * quantity.';--> statement-breakpoint
COMMENT ON TABLE public.products IS 'Products in the catalogue; each has one or more variants with their own price and stock.';--> statement-breakpoint
COMMENT ON TABLE public.product_variants IS 'Sellable variants (size, color) with price and stock.';--> statement-breakpoint
COMMENT ON TABLE public.contacts IS 'Customers.';--> statement-breakpoint
COMMENT ON COLUMN public.contacts.opted_out_at IS 'Set when the customer replied STOP to broadcasts';--> statement-breakpoint
COMMENT ON TABLE public.customer_insights IS 'How each customer buys, worked out from their orders. orders and total_spent count orders that were not cancelled.';--> statement-breakpoint
COMMENT ON COLUMN public.customer_insights.stage IS 'new, regular, one_time, at_risk (late for their usual order), lapsed, window_shopper (asked, never ordered) or lead';--> statement-breakpoint
COMMENT ON COLUMN public.customer_insights.gap_days IS 'Usual days between their orders';--> statement-breakpoint
COMMENT ON COLUMN public.customer_insights.next_due_at IS 'When their next order is expected';--> statement-breakpoint
COMMENT ON COLUMN public.customer_insights.cod_share IS 'Share of their orders paid by cash on delivery, 0 to 1';--> statement-breakpoint
COMMENT ON TABLE public.conversations IS 'One chat per customer and channel inbox.';--> statement-breakpoint
COMMENT ON COLUMN public.conversations.status IS 'open, pending (waiting for the team) or resolved';--> statement-breakpoint
COMMENT ON COLUMN public.conversations.ai_enabled IS 'Whether the AI answers this chat';--> statement-breakpoint
COMMENT ON TABLE public.messages IS 'Chat messages.';--> statement-breakpoint
COMMENT ON COLUMN public.messages.direction IS 'inbound (from the customer) or outbound';--> statement-breakpoint
COMMENT ON COLUMN public.messages.sender_type IS 'contact (customer), user (teammate), ai or system';--> statement-breakpoint
COMMENT ON COLUMN public.messages.is_private IS 'An internal note the customer never sees';--> statement-breakpoint
COMMENT ON TABLE public.inboxes IS 'Connected channels.';--> statement-breakpoint
COMMENT ON COLUMN public.inboxes.channel IS 'whatsapp, instagram, messenger, email or widget (website chat)';--> statement-breakpoint
COMMENT ON TABLE public.labels IS 'Labels the shop puts on chats.';--> statement-breakpoint
COMMENT ON TABLE public.goals IS 'Things the AI follows up on in a chat (payment, cash-on-delivery check, restock).';--> statement-breakpoint
COMMENT ON TABLE public.follow_ups IS 'Scheduled follow-up messages.';--> statement-breakpoint
COMMENT ON TABLE public.ai_usage IS 'Each AI call with its tokens and estimated cost in US dollars.';--> statement-breakpoint
COMMENT ON TABLE public.routines IS 'The shop''s scheduled and event routines.';--> statement-breakpoint
COMMENT ON TABLE public.routine_runs IS 'Each time a routine ran.';
