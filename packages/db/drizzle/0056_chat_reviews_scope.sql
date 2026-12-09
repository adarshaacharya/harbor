-- Shop isolation and the AI analyst's read access for chat_reviews (0055 made the table).
SELECT harbor_scope_to_shop('chat_reviews');--> statement-breakpoint
GRANT SELECT (id, shop_id, conversation_id, covers_until, flagged, score, summary, issues, verdict, created_at) ON public.chat_reviews TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.chat_reviews;--> statement-breakpoint
CREATE POLICY analyst_read ON public.chat_reviews FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.chat_reviews IS 'Quality checks of chats the AI handled: one row per check. flagged = needs a look; score 1-5 from the full review (null when the quick checks found nothing wrong); issues = [{kind, reply, problem}]; verdict = done or wrong (a teammate said it was not a problem).';

