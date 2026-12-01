ALTER TABLE "test_chats" DROP CONSTRAINT "test_chats_playbook_id_playbooks_id_fk";
--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_playbook_id_playbooks_id_fk" FOREIGN KEY ("playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE cascade ON UPDATE no action;