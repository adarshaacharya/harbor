ALTER TABLE "posts" ADD COLUMN "video" text;--> statement-breakpoint
COMMENT ON COLUMN "posts"."video" IS 'One MP4 (an /uploads path) posted instead of photos: a Facebook video, an Instagram Reel, a Telegram video.';
