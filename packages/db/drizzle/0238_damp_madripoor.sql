ALTER TABLE "agents" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "playbooks" ADD COLUMN "template_key" text;--> statement-breakpoint
UPDATE "agents" SET "template_key" = "key"
  WHERE NOT "built_in" AND "key" IN ('order-tracking', 'returns', 'size-guide', 'product-finder', 'bookings', 'phone-advisor');
