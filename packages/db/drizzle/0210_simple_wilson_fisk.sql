CREATE TABLE "chat_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"ref" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "chat_link_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "chat_link_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_links" ADD CONSTRAINT "chat_links_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_links_ref_uq" ON "chat_links" USING btree ("shop_id","ref");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_chat_link_id_chat_links_id_fk" FOREIGN KEY ("chat_link_id") REFERENCES "public"."chat_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_chat_link_id_chat_links_id_fk" FOREIGN KEY ("chat_link_id") REFERENCES "public"."chat_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('chat_links');--> statement-breakpoint
GRANT SELECT ON public.chat_links TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.chat_links;--> statement-breakpoint
CREATE POLICY analyst_read ON public.chat_links FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.chat_links IS 'The shop''s WhatsApp chat links (for a story, flyer, bio): name, the first message, and ref, the code in that message that tags the chat. orders.chat_link_id says which link an order''s chat came from.';--> statement-breakpoint
GRANT SELECT (chat_link_id) ON public.orders TO harbor_analyst;
