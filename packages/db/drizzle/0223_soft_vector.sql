CREATE TABLE "giveaway_draws" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"post_id" uuid NOT NULL,
	"must_include" text,
	"entries" integer NOT NULL,
	"winner_comment_id" uuid,
	"winner_name" text,
	"winner_text" text,
	"drawn_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "giveaway_draws" ADD CONSTRAINT "giveaway_draws_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "giveaway_draws" ADD CONSTRAINT "giveaway_draws_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "giveaway_draws" ADD CONSTRAINT "giveaway_draws_winner_comment_id_social_comments_id_fk" FOREIGN KEY ("winner_comment_id") REFERENCES "public"."social_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "giveaway_draws" ADD CONSTRAINT "giveaway_draws_drawn_by_user_id_users_id_fk" FOREIGN KEY ("drawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "giveaway_draws_post_idx" ON "giveaway_draws" USING btree ("post_id","created_at");--> statement-breakpoint
SELECT harbor_scope_to_shop('giveaway_draws');--> statement-breakpoint
GRANT SELECT ON public.giveaway_draws TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.giveaway_draws;--> statement-breakpoint
CREATE POLICY analyst_read ON public.giveaway_draws FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.giveaway_draws IS 'Giveaway draws on a post (posts.id): must_include is the words an entering comment needed (null: any), entries how many people were in it, winner_name and winner_text the picked commenter and their comment (winner_comment_id is social_comments.id). Picked at random in code; every draw is kept.';
