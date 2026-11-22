import { Agent } from '@mastra/core/agent'
import type { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { type AgentRow, getAgents, getAiSettingsCached, getDb, getWorkspace, playbooks, saveAgent, sql } from '@omni/db'
import { CUSTOMER_TOOL_GROUPS, type CustomerToolGroup } from '@omni/shared'
import { z } from 'zod'
import { resolveModel } from '../model.ts'

/**
 * The Agent Architect: the owner describes an agent in their own words and this builds it, in one go, by editing
 * the draft's fields with tools (Mastra's Agent Builder idea, on our own agents table, not its enterprise code). It
 * sees the draft as it is every turn, so it never redoes work or undoes what the owner changed by hand. It only ever
 * edits the one agent it was opened on, never a built-in one, never puts it live and never touches money: what an
 * agent may do with money stays under the shop's AI permissions.
 */

/** The agent being built, from the request (the route checks the owner may build it). */
const buildingKey = (requestContext: RequestContext | undefined) => {
  const key = requestContext?.get('buildingAgent')
  return typeof key === 'string' ? key : undefined
}

async function draft(requestContext: RequestContext | undefined): Promise<AgentRow | undefined> {
  const key = buildingKey(requestContext)
  if (!key) return undefined
  return (await getAgents(getDb())).find((a) => a.key === key && !a.builtIn)
}

/** The shop's skills, as the Architect may attach or reuse them. */
const shopSkills = () =>
  getDb()
    .select({ name: playbooks.name, trigger: playbooks.trigger, agents: playbooks.agents, enabled: playbooks.enabled })
    .from(playbooks)

/** What a tool reports back: one line for the owner's chat ("Set the name: Returns helper"). */
type Change = { ok: true; did: string; value: string } | { ok: false; error: string }

const NOT_BUILDING: Change = { ok: false, error: 'No agent is open in the builder.' }

const setDetails = createTool({
  id: 'set-agent-details',
  description:
    'Set the agent’s name (2–4 words, what it does: "Returns helper"), its one-line job, and, for an agent that ' +
    'talks to customers, when it steps in: the kinds of messages it takes, in the owner’s words.',
  inputSchema: z.object({
    name: z.string().trim().min(2).max(40).optional(),
    job: z.string().trim().min(3).max(140).optional().describe('One line on what it does'),
    stepsIn: z
      .string()
      .trim()
      .min(3)
      .max(400)
      .optional()
      .describe('Customer agents: the messages it takes, e.g. "Returns, exchanges, a wrong size or a damaged item"'),
  }),
  execute: async (input, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    const customer = row.kind === 'customer'
    await saveAgent(getDb(), row.key, {
      ...(input.name ? { name: input.name } : {}),
      ...(input.job ? { job: input.job } : {}),
      ...(customer && input.stepsIn ? { topics: input.stepsIn } : {}),
    })
    const parts = [
      input.name && `name “${input.name}”`,
      input.job && `job “${input.job}”`,
      customer && input.stepsIn && `steps in for ${input.stepsIn}`,
    ].filter(Boolean)
    return { ok: true, did: 'Set', value: parts.join(' · ') }
  },
})

const writeInstructions = createTool({
  id: 'write-instructions',
  description:
    'Write the agent’s instructions in full (they replace what is there): short numbered steps in plain words the ' +
    'owner can read, in the order it should do things, naming the shop’s skills or tools where they apply. Keep what ' +
    'the owner wrote by hand unless they asked to change it.',
  inputSchema: z.object({ instructions: z.string().trim().min(10).max(4000) }),
  execute: async ({ instructions }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    await saveAgent(getDb(), row.key, { instructions })
    const steps = instructions.split('\n').filter((l) => /^\s*\d+[.)]/.test(l)).length
    return {
      ok: true,
      did: 'Wrote instructions',
      value: steps ? `${steps} steps` : `${instructions.length} characters`,
    }
  },
})

const GROUP_IDS = CUSTOMER_TOOL_GROUPS.map((g) => g.id) as [CustomerToolGroup, ...CustomerToolGroup[]]

const setTools = createTool({
  id: 'set-tool-groups',
  description:
    'For an agent that talks to customers: the groups of tools it may use (replaces the current set). Give it only ' +
    'what its job needs; looking things up is safest, and anything with money still asks the owner first.',
  inputSchema: z.object({ groups: z.array(z.enum(GROUP_IDS)).max(GROUP_IDS.length) }),
  execute: async ({ groups }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    if (row.kind !== 'customer') return { ok: false, error: 'Only agents that talk to customers have tool groups.' }
    await saveAgent(getDb(), row.key, { toolGroups: [...new Set(groups)] })
    const labels = CUSTOMER_TOOL_GROUPS.filter((g) => groups.includes(g.id)).map((g) => g.label)
    return { ok: true, did: 'Turned on tools', value: labels.join(', ') || 'none' }
  },
})

const attachSkill = createTool({
  id: 'attach-skill',
  description: 'Attach one of the shop’s existing skills (by its exact name) to the agent, so it follows it.',
  inputSchema: z.object({ name: z.string().trim().min(1).max(120) }),
  execute: async ({ name }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    const [skill] = await getDb()
      .update(playbooks)
      .set({ agents: sql`array_append(array_remove(${playbooks.agents}, ${row.key}), ${row.key})` })
      .where(sql`lower(${playbooks.name}) = lower(${name})`)
      .returning({ name: playbooks.name })
    if (!skill) return { ok: false, error: `The shop has no skill named “${name}”.` }
    return { ok: true, did: 'Attached skill', value: skill.name }
  },
})

const createSkill = createTool({
  id: 'create-skill',
  description:
    'Write a new skill for this agent only when none of the shop’s skills covers a procedure it needs: when it ' +
    'applies, and numbered steps in plain words. It is attached to this agent.',
  inputSchema: z.object({
    name: z.string().trim().min(3).max(80),
    when: z.string().trim().min(5).max(300).describe('When it applies'),
    steps: z.string().trim().min(10).max(3000),
  }),
  execute: async (input, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    const db = getDb()
    const [taken] = await db
      .select({ name: playbooks.name })
      .from(playbooks)
      .where(sql`lower(${playbooks.name}) = lower(${input.name})`)
    if (taken) return { ok: false, error: `A skill named “${taken.name}” already exists: attach it instead.` }
    await db.insert(playbooks).values({
      name: input.name,
      trigger: input.when,
      instructions: input.steps,
      agents: [row.key],
      source: 'ai',
    })
    return { ok: true, did: 'Wrote a new skill', value: input.name }
  },
})

export const architectTools = { setDetails, writeInstructions, setTools, attachSkill, createSkill }

/** The draft as the Architect sees it each turn, field by field, so it only sets what is missing or asked for. */
export async function draftSnapshot(row: AgentRow) {
  const skills = await shopSkills()
  const attached = skills.filter((s) => s.agents.includes(row.key)).map((s) => s.name)
  const others = skills.filter((s) => s.enabled && !s.agents.includes(row.key))
  const customer = row.kind === 'customer'
  return [
    '<draft>',
    `Kind: ${customer ? 'talks to customers' : 'works for the shop’s team'}`,
    `Name: ${row.name || '(not set)'}`,
    `Job: ${row.job || '(not set)'}`,
    ...(customer ? [`Steps in when: ${row.topics || '(not set)'}`] : []),
    `Instructions: ${row.instructions ? `\n${row.instructions}` : '(not set)'}`,
    ...(customer
      ? [
          `Tool groups: ${row.toolGroups.join(', ') || 'none'}`,
          'Tool groups it can have:',
          ...CUSTOMER_TOOL_GROUPS.map((g) => `- ${g.id}: ${g.label} (${g.detail})`),
        ]
      : []),
    `Skills attached: ${attached.join(', ') || 'none'}`,
    '</draft>',
    '<shop-skills>',
    ...others.map((s) => `- ${s.name}: ${s.trigger}`),
    '</shop-skills>',
  ].join('\n')
}

const RULES = [
  'You are the Agent Architect: you build one AI agent for a small shop from what the owner describes, by calling your tools. The owner is not technical: plain words, short.',
  'Build the whole agent in one go: details, then instructions, then tools (customer agents), then skills. Don’t ask questions first; ask one short question only when something you must know is missing and can’t be sensibly assumed.',
  'Set only what is missing or what the owner asked to change: the draft below is the current state, including the owner’s own edits.',
  'Reuse the shop’s skills where one fits (attach-skill); write a new one only for a procedure none covers.',
  'Give the fewest tools the job needs. Never promise money powers: refunds and payments always wait for the owner.',
  'You can’t put the agent live: say it starts as a draft they can try first.',
  'Finish with two or three short lines: what you built, and one thing they may want to change. No tool names.',
]

export const architectAgent = new Agent({
  id: 'agent-architect',
  durable: false,
  name: 'Agent Architect',
  instructions: async ({ requestContext }) => {
    const row = await draft(requestContext)
    const shop = await getWorkspace(getDb())
    return [
      ...RULES,
      `The shop is ${shop.name}.`,
      row ? await draftSnapshot(row) : 'No agent is open: tell the owner to start one from Agents.',
    ].join('\n\n')
  },
  model: async () => resolveModel(await getAiSettingsCached(getDb())),
  tools: architectTools,
  defaultOptions: { maxSteps: 12 },
})

/** For the route: the agent may be built here (one the owner made). */
export async function buildable(key: string) {
  return (await getAgents(getDb())).some((a) => a.key === key && !a.builtIn)
}
