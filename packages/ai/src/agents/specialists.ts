import { type AgentRow, aiLimitCached, currentShopId, type Db, specialistAgents } from '@harbor/db'
import type { Agent, DelegationStartContext, DelegationStartResult } from '@mastra/core/agent'
import type { AgentBackgroundConfig } from '@mastra/core/background-tasks'
import type { RequestContext } from '@mastra/core/request-context'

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

/** How long one background task for the team may run, like a background job. */
const SPECIALIST_TIMEOUT_MS = 30 * 60_000

/**
 * The team for one request, as Mastra subagents. Only the operations agent itself gets one: a chat with an agent
 * the owner made works alone. Agents are kept between requests until their row changes.
 *
 * Each specialist may also work in the background (a Task with its own card) when the operations agent asks for it
 * on the call (`_background: { disposition: 'deferred' }`); by default it answers inline. Mastra reads which tools
 * may go to the background from the lead's `backgroundTasks.tools`, which it keeps by reference, and our team comes
 * from the database, so each specialist is added to that record as it joins. Recheck after a Mastra upgrade.
 */
export function specialistTeam(database: Db, build: (row: AgentRow) => Agent, background: AgentBackgroundConfig) {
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
      const key = specialistToolKey(row.key)
      team[key] = hit.agent
      if (background.tools !== 'all' && background.tools && !background.tools[key])
        background.tools[key] = { enabled: true, defaultDisposition: 'foreground', timeoutMs: SPECIALIST_TIMEOUT_MS }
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
    'When a request is clearly one of their jobs (a campaign or posts for Marketing, a stock check for Stock, a payments report for Money), hand it to that agent with the whole task in one prompt, then pass its answer on in a few words of your own; never redo its work. This holds for big jobs too: a job that is clearly one agent’s (planning posts, a catalogue check, a money report) goes to that agent rather than to your own plan, and you do not ask the owner questions it can settle. Quick questions and one or two changes you answer yourself. A task that spans two of them goes to each in turn. Only you hand out work, and nobody on the team talks to customers.',
    'A hand-off answers inline by default. For long work (planning many posts, going through the whole catalogue, a month of payments), send it to the background instead by adding _background: { disposition: "deferred" } to the call, with a short title on the prompt\'s first line (under 8 words; the owner sees it on its card in this chat). Then tell the owner in one line who is on it and that its card in this chat shows how it goes; when its answer comes back, sum it up. Work in the background still asks the owner before each change: they answer on its card in this chat, and the task carries on.',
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
