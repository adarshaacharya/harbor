ALTER TABLE "playbooks" ADD COLUMN "imported_from" text;--> statement-breakpoint
ALTER TABLE "playbooks" ADD COLUMN "needs_tests" boolean DEFAULT false NOT NULL;