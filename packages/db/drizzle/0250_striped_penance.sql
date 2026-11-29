ALTER TABLE "messages" ADD COLUMN "artifact_run_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_artifact_run_id_artifact_runs_id_fk" FOREIGN KEY ("artifact_run_id") REFERENCES "public"."artifact_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
COMMENT ON COLUMN public.messages.artifact_run_id IS 'The artifact run (artifact_runs.id) this message opened: a card the customer taps through in the chat.';
