-- Contacts join the live feed (the inbox customer panel updates when the AI saves a detail).
-- conversationId is null for contact rows.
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
        WHEN 'conversations' THEN NEW.id::text
      END
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER contacts_notify AFTER INSERT OR UPDATE ON contacts
  FOR EACH ROW EXECUTE FUNCTION harbor_notify_change();
