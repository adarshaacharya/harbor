CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"job" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"model" text,
	"cheap_model" text,
	"monthly_limit" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agents_shop_key_uq" ON "agents" USING btree ("shop_id","key");--> statement-breakpoint
SELECT harbor_scope_to_shop('agents');--> statement-breakpoint
INSERT INTO "agents" ("shop_id", "key", "name", "job", "kind", "instructions")
  SELECT "shop_id", 'sales', 'Sales agent', 'Talks to your customers, answers, bargains and takes orders.', 'customer', "instructions" FROM "ai_settings"
  ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "agents" ("shop_id", "key", "name", "job", "kind")
  SELECT "shop_id", 'assistant', 'Shop assistant', 'Answers your questions, does tasks for you, and runs your Autopilot jobs.', 'owner' FROM "ai_settings"
  ON CONFLICT DO NOTHING;--> statement-breakpoint
GRANT SELECT (id, shop_id, key, name, job, kind, model, cheap_model, monthly_limit, created_at, updated_at) ON public.agents TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.agents;--> statement-breakpoint
CREATE POLICY analyst_read ON public.agents FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.agents IS 'The shop''s AI agents, one row each: key = sales (talks to customers) or assistant (helps the owner, runs Autopilot jobs), kind = customer or owner, job = what it does, model / cheap_model = model overrides (empty = the shop''s model), monthly_limit = USD a month for its AI calls (empty = only the shop limit). AI cost per agent is in ai_usage by its agent column.';
