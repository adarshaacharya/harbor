ALTER TABLE "ai_tools" ADD COLUMN "agents" text[] DEFAULT '{sales}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tools" ADD COLUMN "template_key" text;