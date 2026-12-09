CREATE TABLE "goal_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"goal_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"message_id" uuid,
	"ai_trace_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"kind" text NOT NULL,
	"objective" text NOT NULL,
	"conversation_id" uuid,
	"contact_id" uuid,
	"order_id" uuid,
	"variant_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"next_check_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 2 NOT NULL,
	"gap_hours" numeric(6, 2) DEFAULT 20 NOT NULL,
	"deadline_at" timestamp with time zone,
	"outcome" text,
	"created_by" "sender_type" NOT NULL,
	"created_by_user_id" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "autopilot" jsonb;--> statement-breakpoint
ALTER TABLE "goal_events" ADD CONSTRAINT "goal_events_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_events" ADD CONSTRAINT "goal_events_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_events" ADD CONSTRAINT "goal_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goal_events_goal_idx" ON "goal_events" USING btree ("goal_id","created_at");--> statement-breakpoint
CREATE INDEX "goals_due_idx" ON "goals" USING btree ("next_check_at") WHERE "goals"."status" = 'active';--> statement-breakpoint
CREATE INDEX "goals_conversation_idx" ON "goals" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goals_order_kind_uq" ON "goals" USING btree ("order_id","kind") WHERE "goals"."order_id" is not null;--> statement-breakpoint
-- Every new shop table calls this: row-level security for the harbor_tenant role (see 0024_multi_shop).
CREATE OR REPLACE FUNCTION harbor_scope_to_shop(t regclass) RETURNS void AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format(
    'CREATE POLICY shop_isolation ON %s TO harbor_tenant USING (shop_id = current_setting(''app.shop_id'', true)) WITH CHECK (shop_id = current_setting(''app.shop_id'', true))',
    t
  );
  EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s (shop_id)', replace(t::text, '"', '') || '_shop_idx', t);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
SELECT harbor_scope_to_shop('goals');--> statement-breakpoint
SELECT harbor_scope_to_shop('goal_events');
