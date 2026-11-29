import { skillInForce } from './ends.ts'
import type { Db } from './index.ts'
import { playbooks } from './schema.ts'

/** The line of the shop's rules a decision followed: the skill, its line number, and the line itself. */
export type RuleCitation = { skill: string; line: number; text: string }

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[“”"'‘’`*_>#-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Finds the line the agent quoted in one of the shop's skills in force (on, not ended), so an ask can say "Returns,
 * line 3". Read here, never taken on the agent's word: a quote that isn't in a skill (made up, or too short to tell)
 * gives nothing, and the ask simply shows no rule.
 */
export async function citeRule(db: Db, quote: string | undefined): Promise<RuleCitation | undefined> {
  const wanted = plain(quote ?? '')
  if (wanted.length < 12) return undefined
  const skills = await db
    .select({ name: playbooks.name, instructions: playbooks.instructions })
    .from(playbooks)
    .where(skillInForce)
  for (const skill of skills) {
    const lines = skill.instructions.split('\n')
    const at = lines.findIndex((l) => plain(l).includes(wanted) || (plain(l).length >= 12 && wanted.includes(plain(l))))
    const line = lines[at]
    if (line !== undefined)
      return {
        skill: skill.name,
        line: at + 1,
        text: line
          .trim()
          .replace(/^[-*\d.)\s]+/, '')
          .slice(0, 300),
      }
  }
  return undefined
}
