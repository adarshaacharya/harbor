CREATE TABLE "ai_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_activity" ADD CONSTRAINT "ai_activity_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_activity" ADD CONSTRAINT "ai_activity_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_activity" ADD CONSTRAINT "ai_activity_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_activity_shop_idx" ON "ai_activity" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_activity_conversation_idx" ON "ai_activity" USING btree ("conversation_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('ai_activity');--> statement-breakpoint
COMMENT ON TABLE public.ai_activity IS 'What the AI did, one row per action: replies sent or held as drafts (replied, drafted, nudged), messages it stayed quiet on, handovers to the team with the reason (handed_over), replies a check stopped and why (reply_stopped), orders it placed, payment links, follow-ups, and what the team did with its drafts. summary is a one-line description; data holds details such as reason, orderNumber, total, currency';
--> statement-breakpoint
GRANT SELECT (id, shop_id, conversation_id, kind, summary, data, reviewed_at, created_at) ON public.ai_activity TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.ai_activity;--> statement-breakpoint
CREATE POLICY analyst_read ON public.ai_activity FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));
