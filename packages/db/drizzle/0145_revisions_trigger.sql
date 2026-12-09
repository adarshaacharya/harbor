-- Saved versions of how the shop runs, kept by one trigger on each table (see `revisions` in schema.ts).
SELECT harbor_scope_to_shop('revisions');--> statement-breakpoint

-- The row as a version keeps it: its columns minus bookkeeping, the table's secrets and noise (`drop_keys`); a
-- knowledge entry from a link or file keeps where it came from, not the fetched text.
CREATE OR REPLACE FUNCTION harbor_revision_snapshot(kind text, r jsonb, drop_keys text[]) RETURNS jsonb AS $$
  SELECT CASE WHEN kind = 'knowledge' AND s->>'kind' <> 'text' THEN s - 'content' ELSE s END
  FROM (SELECT r - ARRAY['shop_id', 'created_at', 'updated_at'] - drop_keys AS s) x
$$ LANGUAGE sql IMMUTABLE;--> statement-breakpoint

-- TG_ARGV: the kind, the column that names the item, then the columns never kept. Who and why come from the
-- connection's app.actor (asActor() in tenant.ts); without one the app made the change.
CREATE OR REPLACE FUNCTION harbor_keep_revision() RETURNS trigger AS $$
DECLARE
  k text := TG_ARGV[0];
  drop_keys text[] := coalesce(TG_ARGV[2:TG_NARGS - 1], '{}');
  r jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  snap jsonb := harbor_revision_snapshot(k, r, drop_keys);
  prev jsonb;
  item text := r->>TG_ARGV[1];
  shop text := r->>'shop_id';
  actor jsonb := nullif(nullif(current_setting('app.actor', true), ''), 'null')::jsonb;
  changed text[] := '{}';
  next_version int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    prev := harbor_revision_snapshot(k, to_jsonb(OLD), drop_keys);
    IF prev = snap THEN RETURN NULL; END IF;
    SELECT coalesce(array_agg(key ORDER BY key), '{}') INTO changed
      FROM jsonb_each(snap) WHERE snap->key IS DISTINCT FROM prev->key;
  END IF;
  -- One version number at a time per item, so two saves at once can't take the same one.
  PERFORM pg_advisory_xact_lock(hashtext(shop || '/' || k || '/' || item));
  SELECT coalesce(max(version), 0) + 1 INTO next_version FROM revisions
    WHERE shop_id = shop AND kind = k AND item_id = item;
  INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, changed_keys, source, actor, user_id, agent_key,
    thread_id, conversation_id, routine_id, reason, restored_from)
  VALUES (shop, k, item, next_version, snap, changed,
    CASE WHEN actor->>'restoredFrom' IS NOT NULL AND TG_OP <> 'DELETE' THEN 'restore'
      WHEN TG_OP = 'INSERT' THEN 'create' WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'update' END,
    coalesce(actor->>'kind', 'system'), actor->>'userId', actor->>'agentKey', actor->>'threadId',
    (actor->>'conversationId')::uuid, (actor->>'routineId')::uuid, left(actor->>'reason', 500),
    (actor->>'restoredFrom')::uuid);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

-- The skill and knowledge triggers this replaces.
DROP TRIGGER IF EXISTS playbooks_keep_version ON playbooks;--> statement-breakpoint
DROP TRIGGER IF EXISTS knowledge_sources_keep_version ON knowledge_sources;--> statement-breakpoint
DROP FUNCTION IF EXISTS harbor_keep_playbook_version();--> statement-breakpoint
DROP FUNCTION IF EXISTS harbor_keep_knowledge_version();--> statement-breakpoint

CREATE TRIGGER routines_keep_revision AFTER INSERT OR UPDATE OR DELETE ON routines
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('routine', 'id', 'failures');--> statement-breakpoint
CREATE TRIGGER playbooks_keep_revision AFTER INSERT OR UPDATE OR DELETE ON playbooks
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('skill', 'id');--> statement-breakpoint
CREATE TRIGGER knowledge_sources_keep_revision AFTER INSERT OR UPDATE OR DELETE ON knowledge_sources
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('knowledge', 'id', 'error');--> statement-breakpoint
CREATE TRIGGER agents_keep_revision AFTER INSERT OR UPDATE OR DELETE ON agents
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('agent', 'id');--> statement-breakpoint
CREATE TRIGGER ai_settings_keep_revision AFTER INSERT OR UPDATE ON ai_settings
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('ai_settings', 'shop_id', 'api_key_encrypted',
    'voice_key_encrypted', 'embedding_key_encrypted', 'photo_key_encrypted', 'checks_key_encrypted', 'saved_keys',
    'each_setup', 'usage_alerts');--> statement-breakpoint
CREATE TRIGGER workspace_settings_keep_revision AFTER INSERT OR UPDATE ON workspace_settings
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('shop', 'shop_id', 'next_order_number', 'onboarding');--> statement-breakpoint
CREATE TRIGGER payment_methods_keep_revision AFTER INSERT OR UPDATE OR DELETE ON payment_methods
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('payment_method', 'id');--> statement-breakpoint
CREATE TRIGGER payment_providers_keep_revision AFTER INSERT OR UPDATE OR DELETE ON payment_providers
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('payment_provider', 'provider', 'credentials_encrypted');--> statement-breakpoint
CREATE TRIGGER courier_accounts_keep_revision AFTER INSERT OR UPDATE OR DELETE ON courier_accounts
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('courier', 'courier', 'credentials_encrypted');--> statement-breakpoint
CREATE TRIGGER ai_tools_keep_revision AFTER INSERT OR UPDATE OR DELETE ON ai_tools
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('tool', 'id', 'secret_encrypted');--> statement-breakpoint
CREATE TRIGGER connectors_keep_revision AFTER INSERT OR UPDATE OR DELETE ON connectors
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('connector', 'id', 'secret_encrypted', 'url_encrypted',
    'definitions', 'last_error', 'checked_at');--> statement-breakpoint
CREATE TRIGGER comment_rules_keep_revision AFTER INSERT OR UPDATE OR DELETE ON comment_rules
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_revision('comment_rule', 'id');--> statement-breakpoint

-- Skill and knowledge history moves over with its dates: each old version is the skill as it is now with that
-- version's words.
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT v.shop_id, 'skill', v.playbook_id::text,
    row_number() OVER (PARTITION BY v.playbook_id ORDER BY v.created_at, v.id),
    harbor_revision_snapshot('skill', to_jsonb(p), '{}')
      || jsonb_build_object('name', v.name, 'trigger', v.trigger, 'instructions', v.instructions, 'source', v.source),
    CASE WHEN row_number() OVER (PARTITION BY v.playbook_id ORDER BY v.created_at, v.id) = 1 THEN 'baseline'
      ELSE 'update' END,
    CASE WHEN v.source = 'ai' THEN 'ai' ELSE 'owner' END, v.created_at
  FROM playbook_versions v JOIN playbooks p ON p.id = v.playbook_id;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT v.shop_id, 'knowledge', v.source_id::text,
    row_number() OVER (PARTITION BY v.source_id ORDER BY v.created_at, v.id),
    harbor_revision_snapshot('knowledge', to_jsonb(k), '{}')
      || jsonb_build_object('title', v.title, 'content', v.content),
    CASE WHEN row_number() OVER (PARTITION BY v.source_id ORDER BY v.created_at, v.id) = 1 THEN 'baseline'
      ELSE 'update' END,
    'owner', v.created_at
  FROM knowledge_versions v JOIN knowledge_sources k ON k.id = v.source_id;--> statement-breakpoint

-- Everything else starts with one version: how it stands today.
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'skill', id::text, 1, harbor_revision_snapshot('skill', to_jsonb(t), '{}'), 'baseline', 'system', updated_at
  FROM playbooks t WHERE NOT EXISTS (SELECT 1 FROM revisions r WHERE r.kind = 'skill' AND r.item_id = t.id::text);--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'knowledge', id::text, 1, harbor_revision_snapshot('knowledge', to_jsonb(t), '{error}'), 'baseline', 'system', updated_at
  FROM knowledge_sources t WHERE NOT EXISTS (SELECT 1 FROM revisions r WHERE r.kind = 'knowledge' AND r.item_id = t.id::text);--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'routine', id::text, 1, harbor_revision_snapshot('routine', to_jsonb(t), '{failures}'), 'baseline', 'system', updated_at FROM routines t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'agent', id::text, 1, harbor_revision_snapshot('agent', to_jsonb(t), '{}'), 'baseline', 'system', updated_at FROM agents t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'ai_settings', shop_id, 1, harbor_revision_snapshot('ai_settings', to_jsonb(t),
    '{api_key_encrypted,voice_key_encrypted,embedding_key_encrypted,photo_key_encrypted,checks_key_encrypted,saved_keys,each_setup,usage_alerts}'),
    'baseline', 'system', updated_at FROM ai_settings t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'shop', shop_id, 1, harbor_revision_snapshot('shop', to_jsonb(t), '{next_order_number,onboarding}'), 'baseline', 'system', updated_at FROM workspace_settings t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'payment_method', id::text, 1, harbor_revision_snapshot('payment_method', to_jsonb(t), '{}'), 'baseline', 'system', updated_at FROM payment_methods t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'payment_provider', provider, 1, harbor_revision_snapshot('payment_provider', to_jsonb(t), '{credentials_encrypted}'), 'baseline', 'system', updated_at FROM payment_providers t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'courier', courier, 1, harbor_revision_snapshot('courier', to_jsonb(t), '{credentials_encrypted}'), 'baseline', 'system', updated_at FROM courier_accounts t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'tool', id::text, 1, harbor_revision_snapshot('tool', to_jsonb(t), '{secret_encrypted}'), 'baseline', 'system', updated_at FROM ai_tools t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'connector', id::text, 1, harbor_revision_snapshot('connector', to_jsonb(t),
    '{secret_encrypted,url_encrypted,definitions,last_error,checked_at}'), 'baseline', 'system', updated_at FROM connectors t;--> statement-breakpoint
INSERT INTO revisions (shop_id, kind, item_id, version, snapshot, source, actor, created_at)
  SELECT shop_id, 'comment_rule', id::text, 1, harbor_revision_snapshot('comment_rule', to_jsonb(t), '{}'), 'baseline', 'system', updated_at FROM comment_rules t;--> statement-breakpoint

-- Owner questions may ask what changed and when, not what the old words were (they can quote anything).
GRANT SELECT (id, shop_id, kind, item_id, version, changed_keys, source, actor, user_id, agent_key, reason, restored_from, created_at) ON public.revisions TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.revisions;--> statement-breakpoint
CREATE POLICY analyst_read ON public.revisions FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.revisions IS 'Every saved version of how the shop runs, newest version highest: kind (routine, skill, knowledge, agent, ai_settings, shop, payment_method, payment_provider, courier, tool, connector, comment_rule) and item_id name the thing; changed_keys lists the settings that changed; source is baseline (as it stood when history began), create, update, delete or restore; actor says who made it: owner (a person), ai (the AI, user_id is who approved it if anyone) or system (the app); reason is why, in their words.';
