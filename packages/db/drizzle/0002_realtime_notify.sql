-- Broadcast every message and conversation change on the `harbor_events` channel.
-- Notifications are delivered when the writing transaction commits, so listeners never see rolled-back data.
CREATE OR REPLACE FUNCTION harbor_notify_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'harbor_events',
    json_build_object(
      'table', TG_TABLE_NAME,
      'op', lower(TG_OP),
      'id', NEW.id,
      'conversationId', CASE WHEN TG_TABLE_NAME = 'messages' THEN NEW.conversation_id ELSE NEW.id END
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER messages_notify AFTER INSERT OR UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION harbor_notify_change();
--> statement-breakpoint
CREATE TRIGGER conversations_notify AFTER INSERT OR UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION harbor_notify_change();
