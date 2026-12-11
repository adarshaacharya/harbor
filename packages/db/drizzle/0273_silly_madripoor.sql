CREATE TABLE "report_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"report_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"summary" text,
	"figures" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"repaired" boolean DEFAULT false NOT NULL,
	"cost_usd" double precision,
	"error" text,
	"ai_trace_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"title" text NOT NULL,
	"question" text,
	"recipe" jsonb NOT NULL,
	"summarize" boolean DEFAULT false NOT NULL,
	"send_when" text DEFAULT 'always' NOT NULL,
	"routine_id" uuid,
	"source_chat_id" text,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_runs_report_idx" ON "report_runs" USING btree ("report_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "reports_shop_idx" ON "reports" USING btree ("shop_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('reports');--> statement-breakpoint
SELECT harbor_scope_to_shop('report_runs');--> statement-breakpoint
GRANT SELECT ON public.reports TO harbor_analyst;--> statement-breakpoint
GRANT SELECT ON public.report_runs TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.reports;--> statement-breakpoint
CREATE POLICY analyst_read ON public.reports FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.report_runs;--> statement-breakpoint
CREATE POLICY analyst_read ON public.report_runs FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.reports IS 'Reports the owner saved from the Assistant chat, re-run by code with no AI: title, question (what the owner asked), recipe (queries: the SQL and the CSV file each fills; commands: the sandbox commands run; outputs: the files kept), summarize, send_when (always, or changed = only when figures moved), routine_id (the routine that schedules it), source_chat_id, created_by_user_id.';--> statement-breakpoint
COMMENT ON TABLE public.report_runs IS 'One run of a saved report: report_id, source (manual = Run now, schedule), status (running, done, failed), summary, figures (key numbers: rows per query file and any totals the script printed), files (name, path, type, size of each file made), repaired, cost_usd, error (why it failed), started_at, finished_at.';
