CREATE TABLE "stock_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" text DEFAULT nullif(current_setting('app.shop_id', true), '') NOT NULL,
	"variant_id" uuid NOT NULL,
	"change" integer NOT NULL,
	"stock_after" integer NOT NULL,
	"reason" text NOT NULL,
	"ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_shop_id_organizations_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_moves_variant_idx" ON "stock_moves" USING btree ("variant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
SELECT harbor_scope_to_shop('stock_moves');--> statement-breakpoint
GRANT SELECT ON public.stock_moves TO harbor_analyst;--> statement-breakpoint
DROP POLICY IF EXISTS analyst_read ON public.stock_moves;--> statement-breakpoint
CREATE POLICY analyst_read ON public.stock_moves FOR SELECT TO harbor_analyst USING (shop_id = current_setting('app.shop_id', true));--> statement-breakpoint
COMMENT ON TABLE public.stock_moves IS 'Every change to a product option''s stock (variant_id): change (+/-), stock_after, reason (sale, cancelled, order change, return, restock, count, edit, store sync, changed) and ref (an order number or supplier order). Written by a trigger, so it covers every change.';--> statement-breakpoint
CREATE OR REPLACE FUNCTION harbor_log_stock_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stock IS DISTINCT FROM OLD.stock THEN
    INSERT INTO stock_moves (shop_id, variant_id, change, stock_after, reason, ref)
    VALUES (
      NEW.shop_id, NEW.id, NEW.stock - OLD.stock, NEW.stock,
      coalesce(nullif(current_setting('harbor.stock_reason', true), ''), 'changed'),
      nullif(current_setting('harbor.stock_ref', true), '')
    );
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS stock_moves_log ON product_variants;--> statement-breakpoint
CREATE TRIGGER stock_moves_log AFTER UPDATE OF stock ON product_variants FOR EACH ROW EXECUTE FUNCTION harbor_log_stock_move();
