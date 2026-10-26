CREATE TABLE "agent_status" (
	"user_id" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'online' NOT NULL,
	"last_assigned_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "away_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "business_hours" jsonb DEFAULT '{"enabled":false,"days":{"mon":{"open":true,"from":"10:00","to":"18:00"},"tue":{"open":true,"from":"10:00","to":"18:00"},"wed":{"open":true,"from":"10:00","to":"18:00"},"thu":{"open":true,"from":"10:00","to":"18:00"},"fri":{"open":true,"from":"10:00","to":"18:00"},"sat":{"open":false,"from":"10:00","to":"18:00"},"sun":{"open":false,"from":"10:00","to":"18:00"}}}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "away_message" text DEFAULT 'Thanks for your message! We''re closed right now and will reply when we open.' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "auto_assign" text DEFAULT 'needed' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "max_open_chats" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_status" ADD CONSTRAINT "agent_status_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;