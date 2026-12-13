CREATE TABLE "chat_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid NOT NULL,
	"agent_key" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"shopping" boolean DEFAULT false NOT NULL,
	"result" text DEFAULT 'open' NOT NULL,
	"credit" text,
	"team_helped" boolean DEFAULT false NOT NULL,
	"order_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"sales" numeric(12, 2) DEFAULT 0 NOT NULL,
	"returned" numeric(12, 2) DEFAULT 0 NOT NULL,
	"trial_id" uuid,
	"tried" boolean,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_results" ADD CONSTRAINT "chat_results_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_results" ADD CONSTRAINT "chat_results_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_results" ADD CONSTRAINT "chat_results_trial_id_agent_trials_id_fk" FOREIGN KEY ("trial_id") REFERENCES "public"."agent_trials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_results_stretch_uq" ON "chat_results" USING btree ("conversation_id","ended_at");--> statement-breakpoint
CREATE INDEX "chat_results_ended_idx" ON "chat_results" USING btree ("shop_id","ended_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chat_results_trial_idx" ON "chat_results" USING btree ("trial_id") WHERE "chat_results"."trial_id" is not null;--> statement-breakpoint
SELECT harbor_scope_to_shop('chat_results');--> statement-breakpoint
GRANT SELECT ON public.chat_results TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.chat_results;--> statement-breakpoint
CREATE POLICY analyst_read ON public.chat_results FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.chat_results IS 'What came of each stretch of chat the AI handled (a stretch ends when the chat goes quiet): result = open (within 3 days, nothing ordered yet), sold (an order in the chat during the stretch or within 3 days after), lost (the customer was shopping and nothing was ordered) or support (not shopping, nothing ordered). shopping = they showed buying interest, searched products or asked a price; credit = ai_order (the AI placed it), suggested (they bought a product the AI showed) or after_chat; team_helped = a teammate replied too; order_ids, sales (order totals), returned (amount that came back); trial_id and tried = the agent trial and whether this chat had the new version. These are sales after AI chats, not proof the AI caused them.';
