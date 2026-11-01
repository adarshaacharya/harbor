/**
 * What the Sales agent does when the shop wrote no rule of its own. When to call a person and when to follow up are
 * the shop's call (its skills), not fixed flows.
 *
 * When to call a person is the shop's call (a skill like "When to call a person"), not a fixed rule. The quick
 * checks on each message (the Decisions model, the photo reader) become signals the Sales agent weighs against
 * those rules. Only a customer asking for a person, and tricks, always go to the team.
 */

/** A Decisions score from here up means the customer may be upset, want their money back, or want a person. */
export const HANDOVER_FROM = 0.6

/** What the agent does when the shop wrote no rule of its own: the old fixed behaviour. */
export const DEFAULT_HANDOVER_RULE =
  'If the shop has no skill about when to call a person: hand over when the customer is upset or complains, or wants money back without anything coming back and you have no tool for it. A damaged, wrong or unwanted item is a return, not a reason to hand over: follow the return steps.'

/** The checks on this message, as a note for this run only; empty when nothing stood out. */
export function handoverSignals(signals: { needsPerson?: number; damagePhoto?: boolean }) {
  const seen = [
    signals.needsPerson !== undefined && signals.needsPerson >= HANDOVER_FROM
      ? 'the customer may be upset, want their money back, or want a person'
      : '',
    signals.damagePhoto ? 'their photo looks like a damaged or wrong item' : '',
  ].filter(Boolean)
  if (!seen.length) return undefined
  return `[Checks on this message: ${seen.join('; ')}. Decide what to do by the shop’s rules on when to call a person and on returns; a customer asking for a person always gets one.]`
}

/**
 * Follow-up timing is the shop's call too (a skill about follow-ups). Without one, the old default. The hard limits
 * stay in code whatever the skill says: 1 to 72 hours, at most two unanswered nudges, quiet hours, the 24-hour window.
 */
export const DEFAULT_FOLLOW_UP_RULE =
  'If the shop has no skill about follow-ups: after sending a payment link, or when a customer goes quiet in the middle of choosing or ordering, plan one in about 3 to 20 hours with what to follow up about; never after a goodbye, a complaint or a handover.'
