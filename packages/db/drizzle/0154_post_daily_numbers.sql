CREATE TABLE "post_account_days" (
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"account_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"day" date NOT NULL,
	"followers" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_account_days_account_id_day_pk" PRIMARY KEY("account_id","day")
);
--> statement-breakpoint
CREATE TABLE "post_days" (
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"post_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"day" date NOT NULL,
	"likes" integer DEFAULT 0 NOT NULL,
	"comments" integer DEFAULT 0 NOT NULL,
	"shares" integer,
	"saves" integer,
	"views" integer,
	"reach" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_days_post_id_account_id_day_pk" PRIMARY KEY("post_id","account_id","day")
);
--> statement-breakpoint
ALTER TABLE "post_account_days" ADD CONSTRAINT "post_account_days_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_days" ADD CONSTRAINT "post_days_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_days" ADD CONSTRAINT "post_days_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_days_day_idx" ON "post_days" USING btree ("shop_id","day");--> statement-breakpoint
SELECT harbor_scope_to_shop('post_account_days');--> statement-breakpoint
SELECT harbor_scope_to_shop('post_days');--> statement-breakpoint
GRANT SELECT (shop_id, account_id, channel, day, followers) ON public.post_account_days TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.post_account_days;--> statement-breakpoint
CREATE POLICY analyst_read ON public.post_account_days FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.post_account_days IS 'Followers of each account the shop posts to, one row per account per day (day in the shop''s timezone): account_id is the inbox (Facebook Page or Instagram) or the Telegram channel id used in posts.account_ids; channel is facebook, instagram or telegram; followers is the count that day (Telegram: subscribers). Growth over a period = last day minus first day.';--> statement-breakpoint
GRANT SELECT (shop_id, post_id, account_id, channel, day, likes, comments, shares, saves, views, reach) ON public.post_days TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.post_days;--> statement-breakpoint
CREATE POLICY analyst_read ON public.post_days FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.post_days IS 'How each post did on each account, one row per post, account and day: likes, comments, shares, saves, views and reach are running totals as last read that day (null where the app does not give them), so a day''s gain is the difference from the previous row. Join posts on post_id for the words and when it went out. Telegram has no rows (bots get no likes or views).';
