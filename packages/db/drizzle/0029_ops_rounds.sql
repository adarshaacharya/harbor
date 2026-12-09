CREATE TABLE "ops_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"ran_on" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"report" text DEFAULT '' NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ai_trace_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ops_rounds" ADD CONSTRAINT "ops_rounds_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ops_rounds_day_uq" ON "ops_rounds" USING btree ("shop_id","ran_on");--> statement-breakpoint
SELECT harbor_scope_to_shop('ops_rounds');
