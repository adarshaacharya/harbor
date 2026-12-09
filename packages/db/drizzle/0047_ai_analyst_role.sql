-- A read-only role for the owner assistant's SQL tool: SELECT on business tables only, each row limited to the
-- current shop by its own policy, and no access to logins, sessions or columns holding secrets.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'harbor_analyst') THEN
    CREATE ROLE harbor_analyst NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint
GRANT harbor_analyst TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO harbor_analyst;--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['orders', 'order_items', 'contacts', 'customer_insights', 'conversations', 'messages',
    'products', 'product_variants', 'labels', 'goals', 'follow_ups', 'ai_usage', 'routines', 'routine_runs']
  LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO harbor_analyst', t);
    EXECUTE format('DROP POLICY IF EXISTS analyst_read ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY analyst_read ON public.%I FOR SELECT TO harbor_analyst USING (shop_id = current_setting(''app.shop_id'', true))',
      t
    );
  END LOOP;
END
$$;--> statement-breakpoint
-- Inboxes hold channel tokens in config: only the harmless columns.
GRANT SELECT (id, shop_id, channel, name, ai_enabled) ON public.inboxes TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.inboxes;--> statement-breakpoint
CREATE POLICY analyst_read ON public.inboxes FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));
