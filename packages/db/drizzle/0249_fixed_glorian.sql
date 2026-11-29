ALTER TABLE "artifacts" ADD COLUMN "draft_notes" jsonb;--> statement-breakpoint
COMMENT ON COLUMN public.artifacts.draft_notes IS 'About the waiting draft: lines (the words it was made from), sources (which lines each step came from), question (the AI''s one question when the words left a gap).';
