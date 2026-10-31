DROP INDEX "catalog_sources_shop_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_sources_kind_idx" ON "catalog_sources" USING btree ("shop_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_sources_in_use_idx" ON "catalog_sources" USING btree ("shop_id") WHERE "catalog_sources"."enabled";