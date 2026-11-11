import type { Agent, DelegationStartContext, DelegationStartResult } from '@mastra/core/agent'
import type { RequestContext } from '@mastra/core/request-context'
import { type AgentRow, aiLimitCached, currentShopId, type Db, specialistAgents } from '@omni/db'

/**
 * The operations agent's team: each agent the owner made (Marketing, Stock and Money to start with) is a Mastra
 * subagent the operations agent can hand a task to. A specialist is the same owner harness speaking as that agent
 * (its name, job, instructions, model and skills), built from the agents table on each request so a new one can take
 * work at once. Only the operations agent hands out work: a specialist has no team of its own, and the sales agent,
 * which talks to customers, is never on it.
 */

/** A specialist's Mastra id: what a delegation names, and what its AI costs are recorded under. */
export const SPECIALIST_ID_PREFIX = 'specialist-'
export const specialistId = (key: string) => `${SPECIALIST_ID_PREFIX}${key}`

/** Its name among the operations agent's subagents; Mastra calls the tool `agent-<this>`. */
export const specialistToolKey = (key: string) => `team_${key.replace(/[^a-z0-9]/gi, '_')}`

/** Steps one handed-off task may take, like the operations agent's own reply. */
const SPECIALIST_MAX_STEPS = 16

/** The agent key in a specialist's Mastra id, or undefined for any other agent. */
export const specialistKeyOf = (id: string | undefined) =>
  id?.startsWith(SPECIALIST_ID_PREFIX) ? id.slice(SPECIALIST_ID_PREFIX.length) : undefined

/**
 * The team for one request, as Mastra subagents. Only the operations agent itself gets one: a chat with an agent
 * the owner made works alone. Agents are kept between requests until their row changes.
 */
export function specialistTeam(database: Db, build: (row: AgentRow) => Agent) {
  const built = new Map<string, { at: number; agent: Agent }>()
  return async (requestContext: RequestContext) => {
    if ((requestContext.get('agentKey') ?? 'assistant') !== 'assistant') return {}
    const team: Record<string, Agent> = {}
    for (const row of await specialistAgents(database)) {
      const id = `${currentShopId()}:${row.key}`
      const at = row.updatedAt.getTime()
      let hit = built.get(id)
      if (hit?.at !== at) {
        hit = { at, agent: build(row) }
        built.set(id, hit)
      }
      team[specialistToolKey(row.key)] = hit.agent
    }
    return team
  }
}

/** What the operations agent is told about its team, from each agent's own description. */
export async function teamGuide(database: Db) {
  const team = await specialistAgents(database)
  if (!team.length) return ''
  return [
    `Your team: ${team.map((a) => `${a.name} (agent-${specialistToolKey(a.key)}): ${a.job || 'no job written yet'}`).join('; ')}.`,
    'When a request is clearly one of their jobs (a campaign or posts for Marketing, a stock check for Stock, a payments report for Money), hand it to that agent with the whole task in one prompt, then pass its answer on in a few words of your own; never redo its work. Quick questions and one or two changes you answer yourself. A task that spans two of them goes to each in turn. Only you hand out work, and nobody on the team talks to customers.',
  ].join('\n')
}

/**
 * Before the operations agent hands a task to a specialist: the agent still exists and works for the team, the shop
 * is within its AI budget, and the run speaks as that agent (its words, model, skills and costs) from here on.
 */
export async function startSpecialist(
  database: Db,
  context: DelegationStartContext,
): Promise<DelegationStartResult | undefined> {
  const key = specialistKeyOf(context.primitiveId)
  if (!key) return undefined
  if (!(await specialistAgents(database)).some((a) => a.key === key))
    return { proceed: false, rejectionReason: 'That agent no longer works for the team. Do the task yourself.' }
  if ((await aiLimitCached(database)).paused)
    return { proceed: false, rejectionReason: 'The shop reached its AI budget this month, so the team is paused.' }
  context.requestContext.set('agentKey', key)
  return { proceed: true, modifiedMaxSteps: SPECIALIST_MAX_STEPS }
}
