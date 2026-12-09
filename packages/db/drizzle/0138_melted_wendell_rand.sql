CREATE TABLE "tool_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"key" text NOT NULL,
	"tool_id" text NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tool_runs" ADD CONSTRAINT "tool_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_runs_key_uq" ON "tool_runs" USING btree ("shop_id","key");--> statement-breakpoint
CREATE INDEX "tool_runs_created_idx" ON "tool_runs" USING btree ("created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('tool_runs');--> statement-breakpoint
COMMENT ON TABLE "tool_runs" IS 'Actions an AI run already took, so a rerun returns the saved result instead of acting twice. key hashes what started the run, the tool and its inputs; result is null while unfinished. Kept 30 days.';
