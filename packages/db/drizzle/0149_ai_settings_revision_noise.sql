-- Which templates were installed is the app's bookkeeping, not a setting: AI settings versions leave it out.
DROP TRIGGER IF EXISTS ai_settings_keep_revision ON ai_settings;--> statement-breakpoint
CREATE TRIGGER ai_settings_keep_revision AFTER INSERT OR UPDATE ON ai_settings
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('ai_settings', 'shop_id', 'api_key_encrypted',
    'voice_key_encrypted', 'embedding_key_encrypted', 'photo_key_encrypted', 'checks_key_encrypted', 'saved_keys',
    'each_setup', 'usage_alerts', 'installed_templates');--> statement-breakpoint
DELETE FROM revisions WHERE kind = 'ai_settings' AND changed_keys = '{installed_templates}';
--> statement-breakpoint
UPDATE revisions SET snapshot = snapshot - 'installed_templates' WHERE kind = 'ai_settings';
