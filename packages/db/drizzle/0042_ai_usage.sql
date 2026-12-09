ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'usage';--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"usage_id" text NOT NULL,
	"source" text NOT NULL,
	"agent" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision,
	"conversation_id" uuid,
	"routine_id" uuid,
	"goal_id" uuid,
	"user_id" text,
	"trace_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "monthly_limit" double precision;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "at_limit" text DEFAULT 'pause' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "limit_replies" text DEFAULT 'keep' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "model_prices" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "usage_alerts" jsonb;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_usage_usage_uq" ON "ai_usage" USING btree ("usage_id");--> statement-breakpoint
CREATE INDEX "ai_usage_shop_created_idx" ON "ai_usage" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_trace_idx" ON "ai_usage" USING btree ("trace_id");--> statement-breakpoint
SELECT harbor_scope_to_shop('ai_usage');
