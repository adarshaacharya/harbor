ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'routine';--> statement-breakpoint
DROP INDEX "goals_order_kind_uq";--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "installed_templates" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "routine_id" uuid;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "stop_when" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "follow_up" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "quiet_hours" jsonb DEFAULT '{"from":"21:00","to":"08:00"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goals_routine_order_uq" ON "goals" USING btree ("routine_id","order_id") WHERE "goals"."order_id" is not null and "goals"."routine_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "goals_order_kind_uq" ON "goals" USING btree ("order_id","kind") WHERE "goals"."order_id" is not null and "goals"."routine_id" is null;--> statement-breakpoint
-- Quiet hours move from the old autopilot rules to the shop settings.
UPDATE "workspace_settings" w SET "quiet_hours" = a."autopilot"->'quietHours'
  FROM "ai_settings" a WHERE a."shop_id" = w."shop_id" AND a."autopilot" ? 'quietHours';--> statement-breakpoint
-- Shops that already got the first ready-made routines; the follow-up ones are added by the worker.
UPDATE "ai_settings" SET "installed_templates" = '{morning-check,daily-summary,learning}'
  WHERE "routines_installed_at" IS NOT NULL;--> statement-breakpoint
-- Goals started before routines keep stopping the way they did.
UPDATE "goals" SET "stop_when" = CASE "kind"
    WHEN 'collect_payment' THEN '{paid,cancelled}'::text[]
    WHEN 'confirm_cod' THEN '{paid,cancelled,fulfilled}'::text[]
    WHEN 'win_back' THEN '{replied}'::text[]
    ELSE '{}'::text[] END
  WHERE "status" = 'active';