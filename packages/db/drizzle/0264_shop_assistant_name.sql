-- The Sales agent is now called the Shop assistant: the one AI customers talk to, with abilities. Only shops that kept
-- the old default name and job get the new ones.
UPDATE "agents" SET "name" = 'Shop assistant'
WHERE "key" = 'sales' AND "built_in" AND "name" = 'Sales agent';
--> statement-breakpoint
UPDATE "agents" SET "job" = 'The one AI your customers talk to: answers, sells, takes orders and helps after the sale.'
WHERE "key" = 'sales' AND "built_in" AND "job" = 'Talks to your customers, answers, bargains and takes orders.';
