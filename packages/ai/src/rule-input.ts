import { z } from 'zod'

/**
 * The line of the shop's rules (a skill) an action follows, quoted by the agent. Checked against the shop's skills
 * before it's shown on the ask, so a made-up rule never appears (see citeRule in @harbor/db).
 */
export const ruleInput = z
  .string()
  .max(400)
  .optional()
  .describe('The line of the shop’s rules (a skill) that says to do this, copied exactly; leave out when none does')
