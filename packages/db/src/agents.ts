import {
  AGENT_IDS,
  type AgentIcon,
  type AgentId,
  type BuiltInAgentId,
  type CustomerToolGroup,
  DEFAULT_CUSTOMER_TOOL_GROUPS,
  isBuiltInAgent,
} from '@harbor/shared'
import { eq, type SQL, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { agents, playbooks, routines, testChats } from './schema.ts'
import { requireShopId } from './tenant.ts'
import { aiSpendThisMonth } from './usage.ts'

export type AgentRow = typeof agents.$inferSelect

/** The built-in agents, made for a shop the first time its agents are read. */
const BUILT_IN: Record<BuiltInAgentId, Pick<AgentRow, 'name' | 'icon' | 'job' | 'kind'>> = {
  sales: {
    name: 'Shop assistant',
    icon: 'message-circle',
    job: 'The one AI your customers talk to: answers, sells, takes orders and helps after the sale.',
    kind: 'customer',
  },
  assistant: {
    name: 'Operations agent',
    icon: 'layout-grid',
    job: 'Works for you (shop owner and admins): answers questions about your shop, makes changes you approve, and runs your routines.',
    kind: 'owner',
  },
}

/**
 * Which recorded AI calls (`ai_usage u`) are whose: the sales agent's helpers (photos, checks, memory) count as its,
 * and routines are the operations agent's work.
 */
const BUILT_IN_COST: Record<BuiltInAgentId, SQL> = {
  sales: sql`(u.agent in ('sales-agent', 'sales-draft', 'photo-reader', 'decisions', 'model-check') or (u.agent like 'copilot.%' and u.agent not in ('copilot.job-draft', 'copilot.setup', 'copilot.post')) or u.agent like 'quality.%')`,
  // Drafting an routine from the owner's words is owner-side work too.
  assistant: sql`u.agent in ('shop-assistant', 'routine-agent', 'copilot.job-draft', 'copilot.setup', 'copilot.post')`,
}
/** Calls made as an agent the owner made are recorded as "agent.<key>" (see the AI usage exporter). */
export const agentCost = (key: AgentId) => (isBuiltInAgent(key) ? BUILT_IN_COST[key] : sql`u.agent = ${`agent.${key}`}`)

/** The shop's agents, built-in ones first, making any that are missing. */
export async function getAgents(db: Db): Promise<AgentRow[]> {
  let rows = await db.select().from(agents)
  const missing = AGENT_IDS.filter((key) => !rows.some((r) => r.key === key))
  if (missing.length) {
    await db
      .insert(agents)
      .values(missing.map((key) => ({ key, ...BUILT_IN[key], builtIn: true })))
      .onConflictDoNothing()
    rows = await db.select().from(agents)
  }
  const order = (key: string) => {
    const i = (AGENT_IDS as readonly string[]).indexOf(key)
    return i === -1 ? AGENT_IDS.length : i
  }
  return rows.sort((a, b) => order(a.key) - order(b.key) || a.createdAt.getTime() - b.createdAt.getTime())
}

export async function getAgent(db: Db, key: AgentId): Promise<AgentRow> {
  const rows = await getAgents(db)
  // An agent that was removed falls back to the operations agent, so its jobs and chats keep working.
  const row = rows.find((a) => a.key === key) ?? rows.find((a) => a.key === 'assistant')
  if (!row) throw new Error(`agent ${key} missing`)
  return row
}

/**
 * The customer agents that may take a customer's chats: the owner's own, saying when they step in, and live, or a
 * draft this customer tries out. The sales agent isn't one of them: it has every chat these don't.
 */
export async function customerAgentsFor(db: Db, contactId: string) {
  return (await getAgents(db)).filter(
    (a) => a.kind === 'customer' && !a.builtIn && a.topics && (a.status === 'live' || a.testers.includes(contactId)),
  )
}

/** Whether an agent may run routines and owner chats: one that works for the team. */
export async function canRunJobs(db: Db, key: AgentId) {
  return (await getAgents(db)).some((a) => a.key === key && a.kind === 'owner')
}

/** "Stock checker" becomes "stock-checker"; a number is added when the key is taken. */
function agentKeyFor(name: string, taken: string[]) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'agent'
  let key = base
  for (let n = 2; taken.includes(key) || isBuiltInAgent(key); n++) key = `${base}-${n}`
  return key
}

/**
 * A new agent the owner made: one that works for the team, or one that talks to customers about its topics. A
 * customer agent starts as a draft, so it takes no chats until the owner puts it live.
 */
export async function createAgent(
  db: Db,
  values: {
    name: string
    /** What the Library added it as; one the owner made gets the robot. */
    icon?: AgentIcon
    /** The Library entry it comes from. */
    templateKey?: string
    /** The knowledge entry holding the shop's rules it was made from. */
    madeFromId?: string
    /** The file it was added from (another shop's agent). */
    importedFrom?: string
    job: string
    steps?: string[]
    /** Customer agents: when it hands the chat to the team. */
    handOver?: string[]
    kind: 'customer' | 'owner'
    topics: string
    neverRules?: string[]
    /** A customer agent's tool groups; a new one starts able to look things up. */
    toolGroups?: CustomerToolGroup[]
  },
) {
  const key = agentKeyFor(
    values.name,
    (await getAgents(db)).map((a) => a.key),
  )
  const customer = values.kind === 'customer'
  const [row] = await db
    .insert(agents)
    .values({
      ...values,
      key,
      topics: customer ? values.topics : '',
      handOver: customer ? (values.handOver ?? []) : [],
      status: customer ? 'draft' : 'live',
      toolGroups: customer ? (values.toolGroups ?? DEFAULT_CUSTOMER_TOOL_GROUPS) : [],
    })
    .returning()
  if (!row) throw new Error('agent insert failed')
  cached.clear()
  return row
}

/**
 * Specialists a new shop starts with: owner agents the operations agent hands work to (see agents/specialists.ts in
 * @harbor/ai). Plain rows the owner can edit or remove, so their words here are only a starting point.
 */
const STARTERS: Pick<AgentRow, 'key' | 'name' | 'icon' | 'job' | 'steps'>[] = [
  {
    key: 'marketing',
    icon: 'megaphone',
    name: 'Marketing agent',
    job: 'Plans and drafts posts, broadcasts and offers in the shop’s voice.',
    steps: [
      'Write like the shop talks to its customers: warm, short, in the language they use.',
      'Build posts and offers around what is in stock and selling.',
      'Draft first: posts, broadcasts and offers go out only after the owner approves them.',
    ],
  },
  {
    key: 'stock',
    icon: 'package',
    name: 'Stock agent',
    job: 'Keeps products, sizes and stock right, and spots what needs restocking.',
    steps: [
      'Look for low or missing sizes, products with no stock, and listings that need fixing.',
      'When you suggest a restock, say how much sold lately so the owner can judge.',
      'Many stock or price changes go through one checked list for the owner to approve.',
    ],
  },
  {
    key: 'money',
    icon: 'coins',
    name: 'Money agent',
    job: 'Follows payments, cash on delivery and courier payouts, and makes money reports.',
    steps: [
      'Count money from orders and payments, never guess.',
      'Say which orders a number covers (for example "not cancelled, 1–31 Oct").',
      'Money never moves without the owner: refunds and payouts are always theirs to approve.',
    ],
  },
]

/** Adds the starter specialists to a new shop; any whose key is taken is skipped. */
export async function addStarterAgents(db: Db) {
  await db
    .insert(agents)
    .values(STARTERS.map((s) => ({ ...s, kind: 'owner' as const })))
    .onConflictDoNothing()
  cached.clear()
}

/** The agents the operations agent can hand work to: every agent the owner made (or kept from the starters). */
export async function specialistAgents(db: Db) {
  return (await getAgents(db)).filter((a) => a.kind === 'owner' && !a.builtIn && !isBuiltInAgent(a.key))
}

/** Removes an agent the owner made: its jobs go back to the operations agent, its skills stay in the library. */
export async function deleteAgent(db: Db, key: AgentId) {
  const row = (await getAgents(db)).find((a) => a.key === key)
  if (!row || row.builtIn || isBuiltInAgent(key)) throw new Error('Built-in agents can’t be removed')
  await db.update(routines).set({ agentKey: 'assistant' }).where(eq(routines.agentKey, key))
  await db
    .update(playbooks)
    .set({ agents: sql`array_remove(${playbooks.agents}, ${key})` })
    .where(sql`${key} = any(${playbooks.agents})`)
  // Its own tests go with it.
  await db.delete(testChats).where(eq(testChats.agentKey, key))
  await db.delete(agents).where(eq(agents.key, key))
  cached.clear()
}

const cached = new Map<string, { row: AgentRow; at: number }>()
const CACHE_MS = 10_000

/** One agent for the AI's hot paths, per shop. Saved changes reach it within a few seconds. */
export async function getAgentCached(db: Db, key: AgentId) {
  const id = `${requireShopId()}:${key}`
  const hit = cached.get(id)
  if (hit && Date.now() - hit.at <= CACHE_MS) return hit.row
  const row = await getAgent(db, key)
  cached.set(id, { row, at: Date.now() })
  return row
}

export async function saveAgent(
  db: Db,
  key: AgentId,
  values: Partial<
    Pick<
      AgentRow,
      | 'name'
      | 'job'
      | 'steps'
      | 'handOver'
      | 'model'
      | 'cheapModel'
      | 'monthlyLimit'
      | 'topics'
      | 'neverRules'
      | 'status'
      | 'toolGroups'
      | 'testers'
      | 'builderChat'
    >
  >,
) {
  await getAgents(db)
  await db
    .update(agents)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(agents.key, key))
  cached.clear()
  overCache.clear()
}

/** What one agent's AI calls cost this month. */
export const agentSpend = (db: Db, key: AgentId) => aiSpendThisMonth(db, agentCost(key))

const overCache = new Map<string, { over: boolean; at: number }>()

/** Whether an agent spent its own monthly limit; at most a minute old. No limit set: never. */
export async function agentOverLimit(db: Db, key: AgentId) {
  const id = `${requireShopId()}:${key}`
  const hit = overCache.get(id)
  if (hit && Date.now() - hit.at <= 60_000) return hit.over
  const { monthlyLimit } = await getAgentCached(db, key)
  const over = monthlyLimit !== null && (await agentSpend(db, key)) >= monthlyLimit
  overCache.set(id, { over, at: Date.now() })
  return over
}
