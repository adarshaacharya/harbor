ALTER TABLE "contacts" ADD COLUMN "private_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_fields" ADD COLUMN "private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
GRANT SELECT (private) ON public.customer_fields TO harbor_analyst;--> statement-breakpoint
-- The analyst could read every column of contacts (0047): now every column but private_fields.
REVOKE SELECT ON public.contacts FROM harbor_analyst;--> statement-breakpoint
GRANT SELECT (id, shop_id, name, phone, email, attributes, labels, opted_out_at, created_at, updated_at) ON public.contacts TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.contacts.private_fields IS 'Values of the shop''s private customer fields, by customer_fields.id. Only the team sees them: never granted to harbor_analyst or shown to the AI.';--> statement-breakpoint
COMMENT ON TABLE public.customer_fields IS 'The shop''s own customer fields (e.g. skin type, wedding date): name, description of what the AI looks for, options (allowed values, empty for any text), private (only the team sees it; its values are not in this database view). A customer''s values for the other fields are in contacts.attributes->''fields'', keyed by this table''s id.';
