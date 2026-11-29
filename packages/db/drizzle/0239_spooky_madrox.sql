ALTER TABLE "agents" ADD COLUMN "steps" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "hand_over" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
-- Each agent's words become a list: one step a line, or a sentence when it was written as one paragraph. A customer
-- agent's lines that say to hand over move to its hand-over reasons.
WITH parts AS (
  SELECT a.id, a.kind, t.n,
    btrim(regexp_replace(t.part, '^\s*(\d+[.)]|[-•*])\s*', '')) AS line
  FROM agents a,
  LATERAL unnest(
    CASE WHEN a.instructions ~ '\n'
      THEN regexp_split_to_array(a.instructions, '\n+')
      ELSE regexp_split_to_array(a.instructions, '(?<=[.!?])\s+(?=[A-Z])')
    END
  ) WITH ORDINALITY AS t(part, n)
),
kept AS (
  SELECT id, n, line, kind = 'customer' AND line ~* '\mhand(s|ing)?\M.{0,20}\m(over|to the team|to a person)\M' AS hands
  FROM parts WHERE length(line) >= 2
)
UPDATE agents a SET
  steps = coalesce((SELECT array_agg(left(line, 500) ORDER BY n) FROM kept k WHERE k.id = a.id AND NOT k.hands), '{}'),
  hand_over = coalesce((SELECT array_agg(left(line, 500) ORDER BY n) FROM kept k WHERE k.id = a.id AND k.hands), '{}');
