-- Agents are known by their key (routines and chats point at it), so their versions are too.
DROP TRIGGER IF EXISTS agents_keep_revision ON agents;--> statement-breakpoint
CREATE TRIGGER agents_keep_revision AFTER INSERT OR UPDATE OR DELETE ON agents
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('agent', 'key');--> statement-breakpoint
UPDATE revisions SET item_id = snapshot->>'key' WHERE kind = 'agent' AND snapshot ? 'key';
