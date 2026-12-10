-- One daily digest instead of four briefings (docs/plans/dashboard-consolidation.md, C2).
-- The Today brief becomes the Daily digest, sent away from the app only (Home shows the same in it).
UPDATE "routines" SET "name" = 'Daily digest', "channels" = '{telegram,email}'::text[]
  WHERE "template_key" = 'today-brief' AND "built_in" = 'today-brief';--> statement-breakpoint
-- The Monday brief was the same digest by email once a week; the daily one adds last week on Mondays.
DELETE FROM "routines" WHERE "template_key" = 'monday-brief' AND "built_in" = 'today-brief';--> statement-breakpoint
-- The Morning check keeps nudging the team and stops retelling what needs the owner, unless the owner rewrote it.
UPDATE "routines" SET "name" = 'Nudge the team', "notify" = 'needed', "instructions" = 'Make sure no customer waits too long for a person. Customers are served by the sales AI and the team.
Check waiting-chats, orders-awaiting-approval and team.
Then act, sparingly:
- A chat waiting over 2 hours: if unassigned, assign-waiting-chat; if assigned (or the AI handed it over), remind-teammate the assignee once.
- Orders awaiting approval over 2 hours: one remind-teammate to an owner or admin, with the oldest order number and all the numbers in the note.
Report in at most 4 bullet lines what you did. The owner sees what needs them on Home, so don’t list it. Needs attention: only when a chat has waited over a day and no one could be reminded.'
  WHERE "template_key" = 'morning-check' AND "instructions" = 'Look over the shop so nothing falls through the cracks. Customers are served by the sales AI and the team.
Check waiting-chats, orders-awaiting-approval, stock-running-out, goals-overview and team.
Then act, sparingly:
- A chat waiting over 2 hours: if unassigned, assign-waiting-chat; if assigned (or the AI handed it over), remind-teammate the assignee once.
- Orders awaiting approval over 2 hours: one remind-teammate to an owner or admin, with the oldest order number and all the numbers in the note.
Report in at most 8 bullet lines: what you found, what you did, and what needs the owner (reorders, stuck goals). Needs attention: anything the owner should do today.';
