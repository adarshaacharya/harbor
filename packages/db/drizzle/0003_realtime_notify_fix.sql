-- Fix: reading NEW.conversation_id fails on tables without that column, even inside an unused CASE branch.
-- Read it through jsonb instead, which returns null when the column is absent.
CREATE OR REPLACE FUNCTION harbor_notify_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'harbor_events',
    json_build_object(
      'table', TG_TABLE_NAME,
      'op', lower(TG_OP),
      'id', NEW.id,
      'conversationId', coalesce(to_jsonb(NEW) ->> 'conversation_id', NEW.id::text)
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
