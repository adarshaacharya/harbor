CREATE INDEX "contacts_labels_idx" ON "contacts" USING gin ("labels");--> statement-breakpoint
-- One set of labels per customer: each customer gets their own labels plus every label on any of their chats.
UPDATE contacts c SET labels = array(
  SELECT DISTINCT l FROM unnest(c.labels || coalesce(
    (SELECT array_agg(x) FROM conversations cv, unnest(cv.labels) x WHERE cv.contact_id = c.id), '{}'::text[]
  )) l ORDER BY l
)
WHERE EXISTS (SELECT 1 FROM conversations cv WHERE cv.contact_id = c.id AND cardinality(cv.labels) > 0);--> statement-breakpoint
COMMENT ON COLUMN public.contacts.labels IS 'The customer''s labels (one set per person; tagging any of their chats tags them). Label names match labels.name';--> statement-breakpoint
COMMENT ON COLUMN public.conversations.labels IS 'Old and no longer updated: labels live on the customer in contacts.labels';
