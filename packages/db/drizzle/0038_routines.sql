ALTER TYPE "public"."notification_kind" ADD VALUE 'routine';--> statement-breakpoint
CREATE TABLE "routine_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"routine_id" uuid NOT NULL,
	"source" text NOT NULL,
	"key" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"report" text DEFAULT '' NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"ai_trace_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "routines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"template_key" text,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"toolsets" text[] DEFAULT '{}'::text[] NOT NULL,
	"notify" text DEFAULT 'needed' NOT NULL,
	"channels" text[] DEFAULT '{inbox}'::text[] NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"paused_reason" text,
	"failures" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"type" text NOT NULL,
	"subject_id" text NOT NULL,
	"summary" text NOT NULL,
	"routed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "routines_installed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "routine_runs" ADD CONSTRAINT "routine_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_runs" ADD CONSTRAINT "routine_runs_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_events" ADD CONSTRAINT "shop_events_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "routine_runs_key_uq" ON "routine_runs" USING btree ("routine_id","key");--> statement-breakpoint
CREATE INDEX "routine_runs_routine_idx" ON "routine_runs" USING btree ("routine_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "routines_shop_idx" ON "routines" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE INDEX "shop_events_unrouted_idx" ON "shop_events" USING btree ("created_at") WHERE routed_at is null;--> statement-breakpoint
ALTER TABLE "telegram_bots" DROP COLUMN "digest_time";--> statement-breakpoint
ALTER TABLE "telegram_bots" DROP COLUMN "last_digest_on";--> statement-breakpoint
SELECT harbor_scope_to_shop('routines');--> statement-breakpoint
SELECT harbor_scope_to_shop('routine_runs');--> statement-breakpoint
SELECT harbor_scope_to_shop('shop_events');
