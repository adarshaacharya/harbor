CREATE TABLE "allow_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"action" text NOT NULL,
	"scope" text NOT NULL,
	"scope_id" text NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "conversation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "source" text DEFAULT 'chat' NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "card" jsonb;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "risk" text DEFAULT 'low' NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "undo" text DEFAULT 'no' NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "fingerprint" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "run_id" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "tool_call_id" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "requested_by_user_id" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "allow_rules" ADD CONSTRAINT "allow_rules_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allow_rules" ADD CONSTRAINT "allow_rules_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "allow_rules_lookup_idx" ON "allow_rules" USING btree ("shop_id","action","scope","scope_id");--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_waiting_idx" ON "approvals" USING btree ("shop_id","status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_tool_call_uq" ON "approvals" USING btree ("run_id","tool_call_id");--> statement-breakpoint
SELECT harbor_scope_to_shop('allow_rules');--> statement-breakpoint
-- Asks already waiting get a deadline from now, so silence means no for them too.
UPDATE "approvals" SET "expires_at" = now() + CASE "kind"
  WHEN 'payment_link' THEN interval '2 hours'
  WHEN 'custom_action' THEN interval '2 hours'
  WHEN 'order_change' THEN interval '48 hours'
  WHEN 'payment_check' THEN interval '48 hours'
  WHEN 'return' THEN interval '72 hours'
  WHEN 'refund' THEN interval '7 days'
  ELSE interval '24 hours' END
WHERE "status" = 'pending';--> statement-breakpoint
UPDATE "approvals" SET "risk" = CASE "kind"
  WHEN 'refund' THEN 'high' WHEN 'payment_check' THEN 'high' WHEN 'payment_link' THEN 'high'
  WHEN 'order_change' THEN 'medium' WHEN 'return' THEN 'medium' WHEN 'custom_action' THEN 'medium'
  ELSE 'low' END,
  "undo" = CASE "kind" WHEN 'order_change' THEN 'partly' WHEN 'return' THEN 'partly' ELSE 'no' END;--> statement-breakpoint
COMMENT ON TABLE public.allow_rules IS 'A wider yes the owner gave from an approval card: this kind of ask is approved on its own for one run, routine or agent until a date. Never for money.';--> statement-breakpoint
COMMENT ON COLUMN public.approvals.source IS 'Where the ask came from: chat (a customer chat), assistant (the owner''s assistant), task (a specialist''s background task) or routine.';--> statement-breakpoint
COMMENT ON COLUMN public.approvals.expires_at IS 'When silence becomes no.';
