ALTER TABLE "workspace_settings" ADD COLUMN "onboarding" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Shops that existed before onboarding are already set up.
UPDATE "workspace_settings" SET "onboarding" = jsonb_build_object('completedAt', now()::text);
