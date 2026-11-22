ALTER TABLE "posts" ADD COLUMN "first_comment" text DEFAULT '' NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN "posts"."first_comment" IS 'Posted as the shop''s own first comment under the post on Facebook and Instagram; empty for none.';
