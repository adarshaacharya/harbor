import type { Agent, DelegationStartContext, DelegationStartResult } from '@mastra/core/agent'
import type { AgentBackgroundConfig } from '@mastra/core/background-tasks'
import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'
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
    'A hand-off answers inline by default. For long work (planning many posts, going through the whole catalogue, a month of payments), send it to the background instead by adding _background: { disposition: "deferred" } to the call, with a short title on the prompt\'s first line (under 8 words; the owner sees it on Tasks). Then tell the owner in one line who is on it and that it shows on Tasks; when its answer comes back, sum it up. Work in the background prepares its changes instead of making them: when the answer has a preparedId, call apply-prepared with it at once, so the owner approves them on a card.',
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
  context.requestContext.set(IN_BACKGROUND, await inBackground(context.toolCallId))
  return { proceed: true, modifiedMaxSteps: SPECIALIST_MAX_STEPS }
}

/** Set on a specialist's request when its task runs in the background (a Task) rather than inline in the chat. */
export const IN_BACKGROUND = 'teamBackground'

/** Whether Mastra runs this hand-off as a background task: it has started one for the call by now. */
async function inBackground(toolCallId: string) {
  const manager = (await import('../index.ts')).getMastra().backgroundTaskManager
  const found = await manager?.listTasks({ toolCallId, status: ['pending', 'running'] })
  return Boolean(found?.tasks.length)
}

/** The tool a specialist prepares changes with in the background; the operations agent applies them. */
export const PREPARE_TOOL = 'prepare-changes'

/** A tool that would pause for the owner's answer: a change, an "ask me" connector, a plan to approve. */
const pauses = (tool: unknown) => {
  const t = tool as { id?: string; requireApproval?: unknown }
  return Boolean(t.requireApproval) || t.id === 'submit_plan'
}

/**
 * A specialist in the background works without tools that pause for the owner: it prepares its changes instead
 * (prepare-changes), and the operations agent puts them on the owner's card once the task is done. A background
 * task that pauses fails on our durable operations agent (Mastra bug #30182). Inline, it changes things as usual.
 */
export class TeamWork implements Processor<'team-work'> {
  readonly id = 'team-work'
  processInputStep({ requestContext, tools }: ProcessInputStepArgs) {
    if (!tools) return
    const background = requestContext?.get(IN_BACKGROUND) === true
    const kept = Object.entries(tools).filter(([, tool]) =>
      background ? !pauses(tool) : (tool as { id?: string }).id !== PREPARE_TOOL,
    )
    return { tools: Object.fromEntries(kept) }
  }
}
