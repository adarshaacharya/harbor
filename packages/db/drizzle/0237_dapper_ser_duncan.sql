ALTER TABLE "agents" ADD COLUMN "icon" text DEFAULT 'bot' NOT NULL;--> statement-breakpoint
UPDATE "agents" SET "icon" = CASE "key"
  WHEN 'sales' THEN 'message-circle'
  WHEN 'assistant' THEN 'layout-grid'
  WHEN 'marketing' THEN 'megaphone'
  WHEN 'stock' THEN 'package'
  WHEN 'money' THEN 'coins'
  WHEN 'order-tracking' THEN 'truck'
  WHEN 'returns' THEN 'undo'
  WHEN 'size-guide' THEN 'ruler'
  WHEN 'product-finder' THEN 'compass'
  WHEN 'bookings' THEN 'calendar'
  WHEN 'phone-advisor' THEN 'smartphone'
  ELSE "icon" END;
