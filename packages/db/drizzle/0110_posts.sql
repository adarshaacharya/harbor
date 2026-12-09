CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"captions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"images" text[] DEFAULT '{}'::text[] NOT NULL,
	"inbox_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"scheduled_at" timestamp with time zone,
	"source" text DEFAULT 'user' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"routine_id" uuid,
	"created_by_user_id" text,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stats_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_status_idx" ON "posts" USING btree ("shop_id","status","scheduled_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('posts');--> statement-breakpoint
GRANT SELECT (id, shop_id, status, caption, captions, images, inbox_ids, product_ids, scheduled_at, source, note, routine_id, approved_at, results, stats_at, created_at, updated_at) ON public.posts TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.posts;--> statement-breakpoint
CREATE POLICY analyst_read ON public.posts FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.posts IS 'Posts for the shop''s Facebook Page and Instagram. status: draft, approval (written by the AI, waiting for the owner), scheduled (goes out at scheduled_at), publishing, posted, failed. caption is shared; captions holds per-app words ({"instagram": "..."}). inbox_ids are the channels posted to (inboxes.id). product_ids are the products shown. source: user or ai. results is one entry per account: {inboxId, channel, externalId, url, error, postedAt, stats: {likes, comments, reach, shares, saves}}; read stats with jsonb, e.g. (r->''stats''->>''likes'')::int from jsonb_array_elements(results) r.';
