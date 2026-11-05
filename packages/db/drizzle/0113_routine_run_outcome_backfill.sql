-- Past runs get an outcome from how they ended, and count as seen so Updates starts with only new runs.
-- Follow-up runs (one per customer) and skipped runs stay out of Updates.
UPDATE public.routine_runs AS rr SET
  outcome = CASE
    WHEN rr.status = 'failed' THEN 'failed'
    WHEN rr.actions @> '[{"kind":"drafted"}]'::jsonb OR rr.actions @> '[{"kind":"suggested"}]'::jsonb THEN 'needs_you'
    WHEN rr.status = 'done' THEN 'found'
    ELSE 'nothing'
  END,
  seen_at = coalesce(rr.finished_at, rr.started_at)
FROM public.routines AS r
WHERE r.id = rr.routine_id AND r.follow_up IS NULL AND rr.status IN ('done', 'quiet', 'failed');--> statement-breakpoint
COMMENT ON COLUMN public.routine_runs.outcome IS 'How the run went for the owner: needs_you (left something waiting for them), found, nothing, or failed. Empty for follow-ups and skipped runs.';--> statement-breakpoint
COMMENT ON COLUMN public.routine_runs.seen_at IS 'When an owner opened the run in Updates; empty means unread.';
