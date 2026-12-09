CREATE TYPE "public"."notification_kind" AS ENUM('mention', 'assigned', 'handover', 'order');--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" "notification_kind" NOT NULL,
	"conversation_id" uuid,
	"order_id" uuid,
	"actor_type" "sender_type" NOT NULL,
	"actor_user_id" text,
	"body" text DEFAULT '' NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
-- Notifications join the live feed (with their owner, so only that teammate refetches), and
-- message events carry the sender type so browsers can alert on new customer messages.
CREATE OR REPLACE FUNCTION harbor_notify_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'harbor_events',
    json_build_object(
      'table', TG_TABLE_NAME,
      'op', lower(TG_OP),
      'id', NEW.id,
      'conversationId', CASE TG_TABLE_NAME
        WHEN 'messages' THEN to_jsonb(NEW) ->> 'conversation_id'
        WHEN 'orders' THEN to_jsonb(NEW) ->> 'conversation_id'
        WHEN 'notifications' THEN to_jsonb(NEW) ->> 'conversation_id'
        WHEN 'conversations' THEN NEW.id::text
      END,
      'senderType', CASE WHEN TG_TABLE_NAME = 'messages' THEN to_jsonb(NEW) ->> 'sender_type' END,
      'userId', CASE WHEN TG_TABLE_NAME = 'notifications' THEN to_jsonb(NEW) ->> 'user_id' END
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notifications_notify AFTER INSERT OR UPDATE ON notifications
  FOR EACH ROW EXECUTE FUNCTION harbor_notify_change();
