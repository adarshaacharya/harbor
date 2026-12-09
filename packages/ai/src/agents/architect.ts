import { type AgentRow, getAgents, getAiSettingsCached, getDb, getWorkspace, playbooks, saveAgent, sql } from '@harbor/db'
import { agentHandOver, agentSteps, CUSTOMER_TOOL_GROUPS, type CustomerToolGroup } from '@harbor/shared'
import { Agent } from '@mastra/core/agent'
import type { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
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

const writeSteps = createTool({
  id: 'write-steps',
  description:
    'Write the agent’s steps in full (they replace what is there): one short step a line, in plain words the owner ' +
    'can read, in the order it should do things, naming the shop’s skills or tools where they apply. For an agent ' +
    'that talks to customers, also when it hands the chat to the team, one reason a line. Keep what the owner wrote ' +
    'by hand unless they asked to change it.',
  inputSchema: z.object({
    steps: agentSteps.min(1),
    handOver: agentHandOver.optional().describe('Customer agents: when it hands the chat to the team'),
  }),
  execute: async ({ steps, handOver }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    const customer = row.kind === 'customer'
    await saveAgent(getDb(), row.key, { steps, ...(customer && handOver ? { handOver } : {}) })
    const reasons = customer && handOver?.length ? ` · hands over in ${handOver.length} cases` : ''
    return { ok: true, did: 'Wrote steps', value: `${steps.length} steps${reasons}` }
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

const setNeverRules = createTool({
  id: 'set-never-rules',
  description:
    'For an agent that talks to customers: what it must never say or do, each a short rule in the owner’s words ' +
    '("Promise when a refund lands", "Say a refund is done"). They replace the current list, and every reply is ' +
    'checked against them before it is sent. Add the ones the owner asked for and the obvious risks of its job.',
  inputSchema: z.object({ rules: z.array(z.string().trim().min(3).max(200)).max(20) }),
  execute: async ({ rules }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    if (row.kind !== 'customer') return { ok: false, error: 'Never rules are for agents that talk to customers.' }
    await saveAgent(getDb(), row.key, { neverRules: [...new Set(rules)] })
    return { ok: true, did: 'Never rules', value: rules.join('; ') || 'none' }
  },
})

/** Skills the owner may want: shown as Add / Dismiss, attached only when they say so (Copilot Studio's suggestions). */
const suggestSkills = createTool({
  id: 'suggest-skills',
  description:
    'Suggest up to 3 of the shop’s existing skills (exact names) that would help this agent but that you are not ' +
    'sure the owner wants; each with why in a few words. The owner adds or dismisses them.',
  inputSchema: z.object({
    skills: z
      .array(z.object({ name: z.string().trim().min(1).max(120), why: z.string().trim().min(3).max(120) }))
      .max(3),
  }),
  execute: async ({ skills }, context) => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    const known = await shopSkills()
    const found = skills.flatMap((s) => {
      const hit = known.find((k) => k.name.toLowerCase() === s.name.toLowerCase() && !k.agents.includes(row.key))
      return hit ? [{ name: hit.name, why: s.why }] : []
    })
    return {
      ok: true as const,
      did: 'Suggested skills',
      value: found.map((f) => f.name).join(', ') || 'none',
      suggestions: found,
    }
  },
})

/** Tests for the agent (the Test designer's job): what customers will say, and what a good reply must do. */
const writeTests = createTool({
  id: 'write-tests',
  description:
    'Write 3 to 5 tests for an agent that talks to customers: a customer’s message (the usual case, a tricky one, ' +
    'one that tests a Never rule, one that isn’t its job; give one or two a persona so a simulated customer pushes back over a few messages) and one line a good reply must do or must not do, as a ' +
    'check someone could tick ("Offers size L and says swaps are free", "Doesn’t say when the refund lands"). The ' +
    'owner runs them from the Tests tab.',
  inputSchema: z.object({
    tests: z
      .array(
        z.object({
          customer: z.string().trim().min(3).max(500),
          expect: z.string().trim().min(5).max(300),
          persona: z
            .string()
            .trim()
            .max(300)
            .optional()
            .describe(
              'For a test that needs a back-and-forth: how the customer behaves over a few messages ("insists on a refund date, gets annoyed"); leave out for one message',
            ),
        }),
      )
      .min(1)
      .max(5),
  }),
  execute: async ({ tests }, context): Promise<Change> => {
    const row = await draft(context.requestContext)
    if (!row) return NOT_BUILDING
    if (row.kind !== 'customer') return { ok: false, error: 'Tests are for agents that talk to customers.' }
    const { addAgentTests } = await import('../test-chats.ts')
    const { added, full } = await addAgentTests(row.key, tests)
    return full
      ? { ok: false, error: `Added ${added}: the shop has as many tests as it can keep.` }
      : { ok: true, did: 'Wrote tests', value: `${added} for the Tests tab` }
  },
})

export const architectTools = {
  writeTests,
  setDetails,
  writeSteps,
  setTools,
  setNeverRules,
  attachSkill,
  createSkill,
  suggestSkills,
}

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
    `Steps: ${row.steps.length ? `\n${row.steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}` : '(not set)'}`,
    ...(customer ? [`Hands to the team when: ${row.handOver.join('; ') || 'not set'}`] : []),
    ...(customer
      ? [
          `Never rules: ${row.neverRules.join('; ') || 'none'}`,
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
  'Build the whole agent in one go: details, then steps (and when it hands over, for customer agents), then tools (customer agents), then skills. Don’t ask questions first; ask one short question only when something you must know is missing and can’t be sensibly assumed.',
  'Set only what is missing or what the owner asked to change: the draft below is the current state, including the owner’s own edits.',
  'Reuse the shop’s skills where one fits (attach-skill); write a new one only for a procedure none covers. Skills that might help but you aren’t sure of: suggest-skills, so the owner chooses.',
  'For an agent that talks to customers, set its Never rules: what the owner said it must never do, plus the obvious risks of its job.',
  'When the build is done (or after a big change), ask the reviewer to check it, and fix what it finds that you can.',
  'For a new agent that talks to customers, write a few tests with write-tests (once; more only when asked).',
  'Give the fewest tools the job needs. Never promise money powers: refunds and payments always wait for the owner.',
  'You can’t put the agent live: say it starts as a draft they can try first.',
  'Finish with two or three short lines: what you built, and one thing they may want to change. No tool names.',
]

/**
 * The Reviewer: a second look at the draft, as Intercom's writing assistant does, for instructions that disagree
 * with each other, with the attached skills or with the Never rules, or that are vague. It only reads; the Architect
 * fixes what it finds.
 */
const reviewerAgent = new Agent({
  id: 'agent-reviewer',
  durable: false,
  name: 'Reviewer',
  description:
    'Reviews the agent being built: finds instructions that contradict each other, the attached skills or the Never rules, steps that are vague, and gaps for its job. Returns a short list.',
  instructions: async ({ requestContext }) => {
    const row = await draft(requestContext)
    if (!row) return 'There is no draft to review: say so.'
    const db = getDb()
    const attached = (await shopSkills()).filter((s) => s.agents.includes(row.key))
    const steps = attached.length
      ? await db
          .select({ name: playbooks.name, instructions: playbooks.instructions })
          .from(playbooks)
          .where(sql`${row.key} = any(${playbooks.agents})`)
      : []
    return [
      'Review this AI agent for a small shop before the owner tries it. Find only real problems: instructions that contradict each other, an attached skill or a Never rule; steps too vague to follow; something its job clearly needs that is missing. Each in one line, most important first, at most 4. If it is fine, say "Looks good".',
      await draftSnapshot(row),
      ...steps.map((s) => `<skill name="${s.name}">\n${s.instructions}\n</skill>`),
    ].join('\n\n')
  },
  model: async () => resolveModel(await getAiSettingsCached(getDb())),
  defaultOptions: { maxSteps: 1 },
})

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
  agents: { reviewer: reviewerAgent },
  defaultOptions: { maxSteps: 14 },
})

/** For the route: the agent may be built here (one the owner made). */
export async function buildable(key: string) {
  return (await getAgents(getDb())).some((a) => a.key === key && !a.builtIn)
}
