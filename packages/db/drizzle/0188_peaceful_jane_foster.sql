ALTER TABLE "workspace_settings" ADD COLUMN "sales_target" numeric(14, 2);--> statement-breakpoint
COMMENT ON COLUMN "workspace_settings"."sales_target" IS 'What the owner wants to sell each calendar month, in the shop currency; null when no target is set.';
