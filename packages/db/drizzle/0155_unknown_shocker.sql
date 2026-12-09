ALTER TABLE "posts" ADD COLUMN "photo_notes" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
GRANT SELECT (photo_notes) ON public.posts TO harbor_analyst;--> statement-breakpoint
COMMENT ON COLUMN public.posts.photo_notes IS 'What each photo of the post shows, as the AI read it (seen), and its alt text sent to Instagram and Facebook (alt), keyed by the photo path in images.';
