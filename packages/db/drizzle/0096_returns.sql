CREATE TABLE "returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"order_id" uuid,
	"store_order_id" text,
	"order_number" integer NOT NULL,
	"currency" text NOT NULL,
	"items" jsonb NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"reason" text NOT NULL,
	"photos" text[] DEFAULT '{}'::text[] NOT NULL,
	"wants" text NOT NULL,
	"exchange_for" text,
	"fits_rules" boolean NOT NULL,
	"judgment" text NOT NULL,
	"state" text DEFAULT 'asked' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decline_note" text,
	"received_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"external_return_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "returns_conversation_idx" ON "returns" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "returns_state_idx" ON "returns" USING btree ("shop_id","state");--> statement-breakpoint
SELECT harbor_scope_to_shop('returns');--> statement-breakpoint
GRANT SELECT (id, shop_id, conversation_id, contact_id, order_id, store_order_id, order_number, currency, items, amount, reason, wants, exchange_for, fits_rules, judgment, state, decided_by, decided_at, decline_note, received_at, closed_at, external_return_id, created_at, updated_at) ON public.returns TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.returns;--> statement-breakpoint
CREATE POLICY analyst_read ON public.returns FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.returns IS 'Returns and exchanges customers asked for in chats, one row per request, run by the Sales agent from the shop''s Returns skill. order_number = the order (chat order: order_id; website order: store_order_id); items = the returned lines (name, variant, quantity, unitPrice); amount = what those items cost, the most a refund can be; wants = refund, exchange or replace (exchange_for says what instead); fits_rules / judgment = the agent''s reading of the shop''s rules; state = asked (waiting for the owner), accepted (customer may send it back), declined, received (shop has it), closed (refunded, exchanged or settled); decided_by = agent or a teammate''s user id.';
