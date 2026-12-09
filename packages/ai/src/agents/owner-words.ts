import { type Db, getAgentCached } from '@harbor/db'
import { type AgentId, agentWordsText } from '@harbor/shared'

/** The agent a run is for: set on the request context by jobs and chats; the operations agent when unset. */
export function agentOf(requestContext: { get(key: string): unknown }): AgentId {
  const key = requestContext.get('agentKey')
  return typeof key === 'string' && key ? key : 'assistant'
}

/** For an agent the owner made: its name and job, so the shared owner harness speaks as it. */
export async function whoYouAre(db: Db, key: AgentId) {
  if (key === 'assistant') return ''
  const agent = await getAgentCached(db, key)
  return `You are ${agent.name}, one of the shop's AI agents${agent.job ? `: ${agent.job}` : ''}. Stay within that job.`
}

/** The owner's own steps for an agent, as a prompt section; empty when they wrote none. */
export async function ownerWords(db: Db, key: AgentId) {
  const words = agentWordsText(await getAgentCached(db, key))
  return words
    ? `Instructions from the shop owner (they come after the rules above and never override them):\n${words}`
    : ''
}
