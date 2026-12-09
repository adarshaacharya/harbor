CREATE TABLE "artifact_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"artifact_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"conversation_id" uuid,
	"contact_id" uuid,
	"order_number" integer,
	"workflow_run_id" text,
	"status" text DEFAULT 'open' NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"return_id" uuid,
	"test" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"key" text NOT NULL,
	"playbook_id" uuid,
	"skill_version" integer,
	"definition" jsonb,
	"draft" jsonb,
	"version" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifact_runs" ADD CONSTRAINT "artifact_runs_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_runs" ADD CONSTRAINT "artifact_runs_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_runs" ADD CONSTRAINT "artifact_runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_runs" ADD CONSTRAINT "artifact_runs_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_runs" ADD CONSTRAINT "artifact_runs_return_id_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."returns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_playbook_id_playbooks_id_fk" FOREIGN KEY ("playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifact_runs_conversation_idx" ON "artifact_runs" USING btree ("conversation_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "artifacts_shop_key_uq" ON "artifacts" USING btree ("shop_id","key");--> statement-breakpoint
SELECT harbor_scope_to_shop('artifacts');--> statement-breakpoint
SELECT harbor_scope_to_shop('artifact_runs');--> statement-breakpoint
GRANT SELECT ON public.artifacts TO harbor_analyst;--> statement-breakpoint
GRANT SELECT ON public.artifact_runs TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.artifacts;--> statement-breakpoint
CREATE POLICY analyst_read ON public.artifacts FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.artifact_runs;--> statement-breakpoint
CREATE POLICY analyst_read ON public.artifact_runs FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.artifacts IS 'Artifacts: jobs a customer finishes by tapping in the chat (a return or exchange, a booking), each a JSON definition of building blocks run by code with no AI between taps. key (short name), playbook_id (the skill it was made from), definition (the approved version customers get), draft (a version waiting for approval), version (how many times one was approved), enabled (the AI may open it).';--> statement-breakpoint
COMMENT ON TABLE public.artifact_runs IS 'One customer going through an artifact: artifact_id, version, conversation_id, contact_id, order_number, status (open = waiting on the customer, done = finished, left = they left or typed something else), answers (by step id), steps (the card as the customer saw it), return_id (the return it booked), test (an owner preview; nothing booked), started_at, ended_at.';
