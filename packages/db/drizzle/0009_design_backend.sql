CREATE TYPE "public"."order_event_kind" AS ENUM('placed', 'updated', 'confirmed', 'fulfilled', 'cancelled', 'paid');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('unpaid', 'paid');--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "order_event_kind" NOT NULL,
	"actor_type" "sender_type" NOT NULL,
	"actor_user_id" text,
	"detail" text,
	"quote" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"name" text DEFAULT 'My shop' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"delivery_fee" numeric(12, 2) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "created_by" "sender_type" DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "subtotal" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_fee" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_status" "payment_status" DEFAULT 'unpaid' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "images" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_events_order_idx" ON "order_events" USING btree ("order_id","created_at");--> statement-breakpoint
ALTER TABLE "labels" ADD CONSTRAINT "labels_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Existing orders had no delivery charge, so their total was the item subtotal.
UPDATE "orders" SET "subtotal" = "total";--> statement-breakpoint
-- History for orders placed before order_events existed, rebuilt from their timestamps.
INSERT INTO "order_events" ("order_id", "kind", "actor_type", "detail", "created_at")
SELECT "id", 'placed', "created_by", NULL, "created_at" FROM "orders";--> statement-breakpoint
INSERT INTO "order_events" ("order_id", "kind", "actor_type", "actor_user_id", "created_at")
SELECT o."id", 'confirmed', 'user', u."id", o."confirmed_at"
FROM "orders" o LEFT JOIN "users" u ON u."id" = o."confirmed_by_user_id"
WHERE o."confirmed_at" IS NOT NULL;--> statement-breakpoint
INSERT INTO "order_events" ("order_id", "kind", "actor_type", "created_at")
SELECT "id", 'fulfilled', 'user', "fulfilled_at" FROM "orders" WHERE "fulfilled_at" IS NOT NULL;--> statement-breakpoint
INSERT INTO "order_events" ("order_id", "kind", "actor_type", "detail", "created_at")
SELECT "id", 'cancelled', 'user', "cancel_reason", "cancelled_at" FROM "orders" WHERE "cancelled_at" IS NOT NULL;--> statement-breakpoint
-- The shop takes its name from the first website chat and its currency from the catalogue.
INSERT INTO "workspace_settings" ("id", "name", "currency")
VALUES (
  true,
  COALESCE((SELECT "name" FROM "inboxes" WHERE "channel" = 'widget' ORDER BY "created_at" LIMIT 1), 'My shop'),
  COALESCE((SELECT "currency" FROM "products" GROUP BY "currency" ORDER BY count(*) DESC LIMIT 1), 'USD')
)
ON CONFLICT DO NOTHING;
