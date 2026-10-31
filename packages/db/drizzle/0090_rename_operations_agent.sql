-- The built-in owner-side agent is renamed: "Shop assistant" read like the person who serves customers.
UPDATE "agents" SET
  "name" = 'Operations agent',
  "job" = 'Works for you (shop owner and admins): answers questions about your shop, makes changes you approve, and runs your Autopilot jobs.'
WHERE "key" = 'assistant' AND "name" IN ('Shop assistant', 'Operations agent');--> statement-breakpoint
COMMENT ON TABLE public.agents IS 'The shop''s AI agents, one row each: key = sales (talks to customers), assistant (the operations agent: helps the owner, runs Autopilot jobs) or a slug for one the owner made; kind = customer or owner, job = what it does, model / cheap_model = model overrides (empty = the shop''s model), monthly_limit = USD a month for its AI calls (empty = only the shop limit). AI cost per agent is in ai_usage by its agent column.';
