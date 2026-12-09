-- Orders join the live feed, so the Orders page and the inbox side panel update when the AI places one.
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
        WHEN 'conversations' THEN NEW.id::text
      END
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER orders_notify AFTER INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION harbor_notify_change();
