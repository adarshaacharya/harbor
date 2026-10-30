ALTER TABLE "notifications" ADD COLUMN "routine_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Earlier routine items start with the routine's name; link them so they open its page too.
UPDATE notifications n SET routine_id = r.id FROM routines r
WHERE n.kind = 'routine' AND n.routine_id IS NULL AND r.shop_id = n.shop_id AND split_part(n.body, E'\n', 1) = r.name;
