CREATE TABLE "knowledge_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"source_id" uuid NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_source_id_knowledge_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_versions_source_idx" ON "knowledge_versions" USING btree ("source_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('knowledge_versions');--> statement-breakpoint
CREATE OR REPLACE FUNCTION harbor_keep_knowledge_version() RETURNS trigger AS $$
BEGIN
  IF NEW.kind = 'text' AND (TG_OP = 'INSERT' OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.content IS DISTINCT FROM OLD.content) THEN
    INSERT INTO knowledge_versions (shop_id, source_id, title, content)
    VALUES (NEW.shop_id, NEW.id, NEW.title, NEW.content);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS knowledge_sources_keep_version ON knowledge_sources;--> statement-breakpoint
CREATE TRIGGER knowledge_sources_keep_version AFTER INSERT OR UPDATE ON knowledge_sources
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_knowledge_version();--> statement-breakpoint
INSERT INTO knowledge_versions (shop_id, source_id, title, content, created_at)
  SELECT shop_id, id, title, content, updated_at FROM knowledge_sources WHERE kind = 'text';--> statement-breakpoint
GRANT SELECT (id, shop_id, source_id, title, content, created_at) ON public.knowledge_versions TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.knowledge_versions;--> statement-breakpoint
CREATE POLICY analyst_read ON public.knowledge_versions FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.knowledge_versions IS 'Every saved version of a typed knowledge entry (knowledge_sources with kind text): its title and text, and when. The newest per source is the current one.';
