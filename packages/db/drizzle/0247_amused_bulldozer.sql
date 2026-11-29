ALTER TABLE "playbooks" ADD COLUMN "uses" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "playbooks" ADD COLUMN "hand_over" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "playbooks" ADD COLUMN "tone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "test_chats" ADD COLUMN "playbook_id" uuid;--> statement-breakpoint
ALTER TABLE "test_chats" ADD CONSTRAINT "test_chats_playbook_id_playbooks_id_fk" FOREIGN KEY ("playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
COMMENT ON COLUMN public.playbooks.uses IS 'Knowledge entries (knowledge_sources.id) the AI reads when it follows this skill.';--> statement-breakpoint
COMMENT ON COLUMN public.playbooks.hand_over IS 'When to hand the chat to the team while following this skill, in the owner''s words.';--> statement-breakpoint
COMMENT ON COLUMN public.playbooks.tone IS 'How the AI should sound while following this skill; empty keeps the agent''s tone.';--> statement-breakpoint
COMMENT ON COLUMN public.test_chats.playbook_id IS 'The skill (playbooks.id) this test belongs to; saving that skill runs these tests first.';
