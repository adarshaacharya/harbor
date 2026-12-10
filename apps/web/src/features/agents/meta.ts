import type { BuiltInAgentId } from '@harbor/shared'

/** What each built-in agent is called and does, until its row loads. */
export const AGENT_META: Record<BuiltInAgentId, { name: string; job: string; when: string; initial: string }> = {
  sales: {
    name: 'Shop assistant',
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

/**
 * What `?tab=` on an agent's page opens. The page is one screen now; links from before (and from the AI) still name
 * the old tabs, so memory and activity open their panels and the rest land on the page.
 */
export const AGENT_TABS = ['activity', 'instructions', 'skills', 'wakes', 'limits', 'memory', 'learned'] as const
export type AgentTab = (typeof AGENT_TABS)[number]
/** Opened beside an agent's page rather than as tabs. */
export type AgentPanel = 'memory' | 'activity' | 'versions'
export const panelOf = (tab: AgentTab | undefined): AgentPanel | undefined =>
  tab === 'memory' || tab === 'learned' ? 'memory' : tab === 'activity' ? 'activity' : undefined

/** The Agents page: the agents, the skills and knowledge they share, and the artifacts made from skills. */
export const AGENTS_PAGE_TABS = ['agents', 'skills', 'knowledge', 'artifacts'] as const
export type AgentsPageTab = (typeof AGENTS_PAGE_TABS)[number]
/** What the header's New menu makes, each in its own dialog (`?new=`). */
export const NEW_THINGS = ['agent', 'skill', 'artifact', 'knowledge', 'agent-file', 'skill-file'] as const
export type NewThing = (typeof NEW_THINGS)[number]
/** Tabs that moved: Library to Agents, Test and Discovery to Review. */
export const OLD_AGENTS_TABS = ['library', 'test', 'discovery'] as const

/** The letter on an agent's avatar. */
export const initialOf = (name: string) => name.trim().charAt(0).toUpperCase() || 'A'
