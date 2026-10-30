ALTER TABLE "inboxes" ADD COLUMN "ai_drafts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Each channel now has one AI mode (off / drafts / auto). Shops that had every reply wait for approval, or
-- drafts only on some channels, keep that as "Drafts" on those channels.
UPDATE inboxes i SET ai_drafts = true FROM ai_settings s
WHERE s.shop_id = i.shop_id
  AND (s.permissions->>'replies' = 'ask' OR coalesce(s.permissions->'draftChannels', '[]'::jsonb) ? i.channel::text);
