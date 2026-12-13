ALTER TABLE "chat_results" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "chat_results" ADD COLUMN "lost_note" text;--> statement-breakpoint
COMMENT ON COLUMN public.chat_results.lost_reason IS 'For a lost chat: why they didn''t buy: price, out_of_stock, not_found (couldn''t find what they wanted), delivery, payment_or_trust, slow_or_no_reply, ai_mistake, just_looking or other. lost_note is one line of what happened.';
