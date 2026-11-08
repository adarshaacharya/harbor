ALTER TABLE "ai_settings" ADD COLUMN "saved_keys" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Keys already saved for each job start the list (the writing key wins when two jobs share a provider).
UPDATE "ai_settings" SET "saved_keys" =
  (CASE WHEN "embedding_provider" IS NOT NULL AND "embedding_provider" <> 'custom' AND "embedding_key_encrypted" IS NOT NULL
    THEN jsonb_build_object("embedding_provider", jsonb_build_object('encrypted', "embedding_key_encrypted", 'hint', coalesce("embedding_key_hint", ''))) ELSE '{}'::jsonb END)
  || (CASE WHEN "voice_provider" IS NOT NULL AND "voice_provider" <> 'custom' AND "voice_key_encrypted" IS NOT NULL
    THEN jsonb_build_object("voice_provider", jsonb_build_object('encrypted', "voice_key_encrypted", 'hint', coalesce("voice_key_hint", ''))) ELSE '{}'::jsonb END)
  || (CASE WHEN "photo_provider" IS NOT NULL AND "photo_provider" <> 'custom' AND "photo_key_encrypted" IS NOT NULL
    THEN jsonb_build_object("photo_provider", jsonb_build_object('encrypted', "photo_key_encrypted", 'hint', coalesce("photo_key_hint", ''))) ELSE '{}'::jsonb END)
  || (CASE WHEN "provider" IS NOT NULL AND "provider" <> 'custom' AND "api_key_encrypted" IS NOT NULL
    THEN jsonb_build_object("provider", jsonb_build_object('encrypted', "api_key_encrypted", 'hint', coalesce("api_key_hint", ''))) ELSE '{}'::jsonb END);
