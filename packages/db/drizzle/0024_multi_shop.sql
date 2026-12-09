-- Multi-shop. Shops are Better Auth organizations; every business table gets a shop_id, and row-level
-- security keeps shops apart: the app runs each request and job as the harbor_tenant role with
-- app.shop_id set (see packages/db/src/tenant.ts). Existing data moves into a first shop.
CREATE TABLE "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"created_at" timestamp NOT NULL,
	"metadata" text,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"role" text DEFAULT 'agent' NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"inviter_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "members_organizationId_idx" ON "members" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "members_userId_idx" ON "members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "members_org_user_uq" ON "members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "invitations_organizationId_idx" ON "invitations" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "invitations_email_idx" ON "invitations" USING btree ("email");--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "active_organization_id" text;--> statement-breakpoint

-- An install with users becomes its first shop: the earliest admin owns it, other admins stay admins.
DO $$
DECLARE
  shop text;
  shop_name text;
BEGIN
  IF EXISTS (SELECT 1 FROM users) THEN
    shop := gen_random_uuid()::text;
    shop_name := coalesce((SELECT name FROM workspace_settings LIMIT 1), 'My shop');
    INSERT INTO organizations (id, name, slug, created_at)
    VALUES (
      shop,
      shop_name,
      trim(both '-' from lower(regexp_replace(shop_name, '[^a-zA-Z0-9]+', '-', 'g'))) || '-' || substr(md5(random()::text), 1, 6),
      now()
    );
    INSERT INTO members (id, organization_id, user_id, role, created_at)
    SELECT gen_random_uuid()::text, shop, u.id,
      CASE
        WHEN u.id = (SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1) THEN 'owner'
        WHEN u.role = 'admin' THEN 'admin'
        ELSE 'agent'
      END,
      u.created_at
    FROM users u;
    UPDATE sessions SET active_organization_id = shop;
  END IF;
END $$;
--> statement-breakpoint

-- shop_id on every business table, filled for existing rows, then required and defaulted from app.shop_id.
DO $$
DECLARE
  t text;
  shop text := (SELECT id FROM organizations LIMIT 1);
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inboxes', 'contacts', 'contact_identities', 'conversations', 'messages', 'conversation_reads', 'labels',
    'canned_responses', 'products', 'product_variants', 'orders', 'order_items', 'order_events',
    'workspace_settings', 'agent_status', 'ai_settings', 'knowledge_sources', 'knowledge_chunks', 'comment_rules',
    'social_comments', 'payment_providers', 'payments', 'payment_attempts', 'follow_ups', 'playbooks',
    'playbook_runs', 'ai_tools', 'ai_tool_calls', 'notifications', 'message_templates', 'broadcasts',
    'broadcast_recipients'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN shop_id text', t);
    EXECUTE format('UPDATE %I SET shop_id = %L', t, shop);
    -- A fresh install has no shop yet; its tables are empty, apart from settings rows made on first use.
    IF shop IS NULL THEN
      EXECUTE format('DELETE FROM %I', t);
    END IF;
    EXECUTE format('ALTER TABLE %I ALTER COLUMN shop_id SET DEFAULT nullif(current_setting(''app.shop_id'', true), '''')', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN shop_id SET NOT NULL', t);
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (shop_id) REFERENCES organizations(id) ON DELETE cascade',
      t, t || '_shop_id_organizations_id_fk'
    );
    EXECUTE format('CREATE INDEX %I ON %I (shop_id)', t || '_shop_idx', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Settings are one row per shop instead of one row per install.
ALTER TABLE "workspace_settings" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD PRIMARY KEY ("shop_id");--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "next_order_number" integer DEFAULT 1001 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "ai_settings" ADD PRIMARY KEY ("shop_id");--> statement-breakpoint
ALTER TABLE "agent_status" DROP CONSTRAINT "agent_status_pkey";--> statement-breakpoint
ALTER TABLE "agent_status" ADD CONSTRAINT "agent_status_shop_id_user_id_pk" PRIMARY KEY ("shop_id","user_id");--> statement-breakpoint
ALTER TABLE "payment_providers" DROP CONSTRAINT "payment_providers_pkey";--> statement-breakpoint
ALTER TABLE "payment_providers" ADD CONSTRAINT "payment_providers_shop_id_provider_pk" PRIMARY KEY ("shop_id","provider");--> statement-breakpoint

-- Each shop numbers its own orders from #1001.
ALTER TABLE "orders" ALTER COLUMN "number" DROP IDENTITY;--> statement-breakpoint
UPDATE "workspace_settings" w SET "next_order_number" = greatest(1001, (SELECT coalesce(max(number), 0) + 1 FROM orders o WHERE o.shop_id = w.shop_id));--> statement-breakpoint

-- Uniques that were install-wide are now per shop.
ALTER TABLE "canned_responses" DROP CONSTRAINT "canned_responses_shortcut_unique";--> statement-breakpoint
ALTER TABLE "labels" DROP CONSTRAINT "labels_name_unique";--> statement-breakpoint
DROP INDEX "contact_identities_channel_external_uq";--> statement-breakpoint
DROP INDEX "message_templates_name_language_uq";--> statement-breakpoint
DROP INDEX "messages_external_id_uq";--> statement-breakpoint
DROP INDEX "orders_number_uq";--> statement-breakpoint
DROP INDEX "orders_status_created_idx";--> statement-breakpoint
DROP INDEX "social_comments_comment_uq";--> statement-breakpoint
DROP INDEX "social_comments_created_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "canned_responses_shortcut_uq" ON "canned_responses" USING btree ("shop_id","shortcut");--> statement-breakpoint
CREATE UNIQUE INDEX "labels_name_uq" ON "labels" USING btree ("shop_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_identities_channel_external_uq" ON "contact_identities" USING btree ("shop_id","channel","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_name_language_uq" ON "message_templates" USING btree ("shop_id","name","language");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_external_id_uq" ON "messages" USING btree ("shop_id","external_id") WHERE "messages"."external_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_number_uq" ON "orders" USING btree ("shop_id","number");--> statement-breakpoint
CREATE INDEX "orders_status_created_idx" ON "orders" USING btree ("shop_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "social_comments_comment_uq" ON "social_comments" USING btree ("shop_id","comment_id");--> statement-breakpoint
CREATE INDEX "social_comments_created_idx" ON "social_comments" USING btree ("shop_id","created_at" DESC NULLS LAST);--> statement-breakpoint

-- The role requests and jobs run as. It is not the table owner, so row-level security applies to it,
-- even when the app connects as a superuser. Auth tables stay unscoped: a person can be in several shops.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'harbor_tenant') THEN
    CREATE ROLE harbor_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT harbor_tenant TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO harbor_tenant;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO harbor_tenant;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO harbor_tenant;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO harbor_tenant;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO harbor_tenant;--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'shop_id' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY shop_isolation ON %I TO harbor_tenant USING (shop_id = current_setting(''app.shop_id'', true)) WITH CHECK (shop_id = current_setting(''app.shop_id'', true))',
      t
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- Live events carry their shop, so browsers only hear about the shop they are in.
CREATE OR REPLACE FUNCTION harbor_notify_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'harbor_events',
    json_build_object(
      'table', TG_TABLE_NAME,
      'op', lower(TG_OP),
      'id', NEW.id,
      'shopId', to_jsonb(NEW) ->> 'shop_id',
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
