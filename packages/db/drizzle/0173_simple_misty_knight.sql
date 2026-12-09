CREATE TABLE "tracked_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"code" text NOT NULL,
	"url" text NOT NULL,
	"message_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"first_click_at" timestamp with time zone,
	"last_click_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tracked_links" ADD CONSTRAINT "tracked_links_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_links" ADD CONSTRAINT "tracked_links_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_links" ADD CONSTRAINT "tracked_links_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_links" ADD CONSTRAINT "tracked_links_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_links_code_uq" ON "tracked_links" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_links_message_url_uq" ON "tracked_links" USING btree ("message_id","url");--> statement-breakpoint
CREATE INDEX "tracked_links_contact_idx" ON "tracked_links" USING btree ("contact_id","first_click_at");--> statement-breakpoint
CREATE INDEX "tracked_links_created_idx" ON "tracked_links" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('tracked_links');--> statement-breakpoint
GRANT SELECT (shop_id, id, url, message_id, conversation_id, contact_id, clicks, first_click_at, last_click_at, created_at) ON public.tracked_links TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.tracked_links;--> statement-breakpoint
CREATE POLICY analyst_read ON public.tracked_links FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.tracked_links IS 'Links sent to customers in chat, one row per link per message: url (where it goes), clicks (opens by people, not link previews), first_click_at, last_click_at. An order counts toward a link when the same contact placed it within 7 days after first_click_at (the latest such link wins).';
