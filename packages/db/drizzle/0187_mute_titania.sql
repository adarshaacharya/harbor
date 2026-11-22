ALTER TABLE "expenses" ADD COLUMN "purchase_order_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_purchase_order_idx" ON "expenses" USING btree ("purchase_order_id");--> statement-breakpoint
COMMENT ON COLUMN "expenses"."purchase_order_id" IS 'The order to a supplier (purchase_orders) this expense paid for; an order can be paid in several parts.';
