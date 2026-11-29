import type { BuiltInAgentId } from '@omni/shared'

/** What each built-in agent is called and does, until its row loads. */
export const AGENT_META: Record<BuiltInAgentId, { name: string; job: string; when: string; initial: string }> = {
  sales: {
    name: 'Sales agent',
    job: 'Talks to your customers, answers, bargains and takes orders.',
    when: 'A customer writes',
    initial: 'S',
  },
  assistant: {
    name: 'Operations agent',
    job: 'Works for you (shop owner and admins): answers questions about your shop, makes changes you approve, and runs your routines.',
    when: 'You ask, or a job is due',
    initial: 'O',
  },
}

/** An agent page's tabs; each agent shows the ones it has. */
export const AGENT_TABS = ['activity', 'instructions', 'skills', 'wakes', 'limits', 'memory'] as const
export type AgentTab = (typeof AGENT_TABS)[number]

/** The Agents page: the agents, the Library to add more from, and the skills and knowledge they share. */
export const AGENTS_PAGE_TABS = ['agents', 'library', 'skills', 'knowledge'] as const
export type AgentsPageTab = (typeof AGENTS_PAGE_TABS)[number]

/** The letter on an agent's avatar. */
export const initialOf = (name: string) => name.trim().charAt(0).toUpperCase() || 'A'
