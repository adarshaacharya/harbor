CREATE TABLE "test_chat_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"test_id" uuid NOT NULL,
	"passed" boolean NOT NULL,
	"reply" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "test_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"chat" jsonb NOT NULL,
	"expect" text NOT NULL,
	"tool_mocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"conversation_id" uuid,
	"learning_id" uuid,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "test_chat_runs" ADD CONSTRAINT "test_chat_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_chat_runs" ADD CONSTRAINT "test_chat_runs_test_id_test_chats_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."test_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_learning_id_learnings_id_fk" FOREIGN KEY ("learning_id") REFERENCES "public"."learnings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "test_chat_runs_test_idx" ON "test_chat_runs" USING btree ("test_id","created_at");--> statement-breakpoint
CREATE INDEX "test_chats_shop_idx" ON "test_chats" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('test_chats');--> statement-breakpoint
SELECT harbor_scope_to_shop('test_chat_runs');--> statement-breakpoint
GRANT SELECT (id, shop_id, name, expect, conversation_id, learning_id, created_at, updated_at) ON public.test_chats TO harbor_analyst;--> statement-breakpoint
GRANT SELECT (id, shop_id, test_id, passed, reply, source, created_at) ON public.test_chat_runs TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.test_chats;--> statement-breakpoint
CREATE POLICY analyst_read ON public.test_chats FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.test_chat_runs;--> statement-breakpoint
CREATE POLICY analyst_read ON public.test_chat_runs FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.test_chats IS 'Saved test chats: a customer chat and one line of what a good AI reply must do (expect). Rerun weekly and before a suggestion is approved; results are in test_chat_runs.';--> statement-breakpoint
COMMENT ON TABLE public.test_chat_runs IS 'Each run of a test chat: passed (the reply did what the test asks), the reply, and source (weekly or manual).';
