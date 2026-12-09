CREATE TABLE "prepared_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"user_id" text,
	"agent_key" text NOT NULL,
	"steps" jsonb NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prepared_changes" ADD CONSTRAINT "prepared_changes_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepared_changes" ADD CONSTRAINT "prepared_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
SELECT harbor_scope_to_shop('prepared_changes');