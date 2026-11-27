ALTER TABLE "orders" ADD COLUMN "deposit" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "preorder_deposit" integer;--> statement-breakpoint
COMMENT ON COLUMN "products"."preorder_deposit" IS 'Pre-orders only: percent (1-100) of a pre-ordered line the customer pays first; the rest when it is ready. Null: no deposit.';--> statement-breakpoint
COMMENT ON COLUMN "orders"."deposit" IS 'Amount asked first for the order''s pre-ordered items, from each product''s preorder_deposit when the order was placed or last changed. Null: none.';
