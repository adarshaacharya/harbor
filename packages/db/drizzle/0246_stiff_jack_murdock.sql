CREATE TABLE "agent_trial_chats" (
	"trial_id" uuid NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"conversation_id" uuid NOT NULL,
	"tried" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_trial_chats_trial_id_conversation_id_pk" PRIMARY KEY("trial_id","conversation_id")
);
--> statement-breakpoint
CREATE TABLE "agent_trials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"agent_key" text NOT NULL,
	"changes" jsonb NOT NULL,
	"before" jsonb NOT NULL,
	"audience" jsonb NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"stop_reason" text,
	"started_by" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agent_trial_chats" ADD CONSTRAINT "agent_trial_chats_trial_id_agent_trials_id_fk" FOREIGN KEY ("trial_id") REFERENCES "public"."agent_trials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_trial_chats" ADD CONSTRAINT "agent_trial_chats_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_trial_chats" ADD CONSTRAINT "agent_trial_chats_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_trials" ADD CONSTRAINT "agent_trials_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_trials" ADD CONSTRAINT "agent_trials_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_trials_agent_idx" ON "agent_trials" USING btree ("shop_id","agent_key","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "agent_trials_running_uq" ON "agent_trials" USING btree ("shop_id","agent_key") WHERE "agent_trials"."status" = 'running';--> statement-breakpoint
SELECT harbor_scope_to_shop('agent_trials');--> statement-breakpoint
SELECT harbor_scope_to_shop('agent_trial_chats');--> statement-breakpoint
GRANT SELECT ON public.agent_trials TO harbor_analyst;--> statement-breakpoint
GRANT SELECT ON public.agent_trial_chats TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.agent_trials;--> statement-breakpoint
CREATE POLICY analyst_read ON public.agent_trials FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.agent_trial_chats;--> statement-breakpoint
CREATE POLICY analyst_read ON public.agent_trial_chats FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.agent_trials IS 'An agent''s changed words tried on some real chats before they are used for all: agent_key (agents.key), changes (the new steps and/or hand_over lines), before (the saved ones then), audience ({kind: share, share: 10|25|50} or {kind: customers, contactIds}), status (running, used = applied for all, stopped), stop_reason (set when it stopped by itself), started_at, ended_at.';--> statement-breakpoint
COMMENT ON TABLE public.agent_trial_chats IS 'Which version each chat got during an agent trial: tried = true means the new version answered it, false the current one. Compare outcomes (chat_reviews, handovers, orders) between the two.';
