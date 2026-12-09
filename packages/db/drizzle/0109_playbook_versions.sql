CREATE TABLE "playbook_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"playbook_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trigger" text NOT NULL,
	"instructions" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_playbook_id_playbooks_id_fk" FOREIGN KEY ("playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "playbook_versions_playbook_idx" ON "playbook_versions" USING btree ("playbook_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('playbook_versions');--> statement-breakpoint
CREATE OR REPLACE FUNCTION harbor_keep_playbook_version() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.name IS DISTINCT FROM OLD.name OR NEW.trigger IS DISTINCT FROM OLD.trigger
    OR NEW.instructions IS DISTINCT FROM OLD.instructions THEN
    INSERT INTO playbook_versions (shop_id, playbook_id, name, trigger, instructions, source)
    VALUES (NEW.shop_id, NEW.id, NEW.name, NEW.trigger, NEW.instructions, NEW.source);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS playbooks_keep_version ON playbooks;--> statement-breakpoint
CREATE TRIGGER playbooks_keep_version AFTER INSERT OR UPDATE ON playbooks
  FOR EACH ROW EXECUTE FUNCTION harbor_keep_playbook_version();--> statement-breakpoint
INSERT INTO playbook_versions (shop_id, playbook_id, name, trigger, instructions, source, created_at)
  SELECT shop_id, id, name, trigger, instructions, source, updated_at FROM playbooks;--> statement-breakpoint
GRANT SELECT (id, shop_id, playbook_id, name, trigger, instructions, source, created_at) ON public.playbook_versions TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.playbook_versions;--> statement-breakpoint
CREATE POLICY analyst_read ON public.playbook_versions FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.playbook_versions IS 'Every saved version of a skill (playbook): its name, when it applies (trigger) and steps (instructions), with who it came from (source: user or ai) and when. The newest per playbook is the current one; playbook_runs created between two versions were answered with the earlier one.';
