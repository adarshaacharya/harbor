ALTER TABLE "ai_settings" ADD COLUMN "embedding_provider" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "embedding_base_url" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "embedding_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "embedding_key_hint" text;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "embedding" vector;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "embedding" vector;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "embedding_model" text;