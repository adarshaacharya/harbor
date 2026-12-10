import {
  type AgentRow,
  addAgentSkill,
  artifacts,
  attachSkill,
  createAgent,
  detachSkill,
  endsAtFor,
  eq,
  getAgents,
  getDb,
  knowledgeSources,
  playbookHistory,
  playbooks,
  rebuildChunks,
  restorePlaybookVersion,
  routines,
  saveAgent,
  saveKnowledge,
  skillNamed,
  sql,
} from '@harbor/db'
import {
  AGENT_ICONS,
  type ApprovalCard,
  CUSTOMER_TOOL_GROUPS,
  type CustomerToolGroup,
  createAgentBody,
  DEFAULT_CUSTOMER_TOOL_GROUPS,
  describeTrigger,
  endsOnField,
  isBuiltInAgent,
  knowledgeTextBody,
  type MadeItem,
  newAgentFields,
  playbookBody,
  updateKnowledgeBody,
} from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { draftNewArtifact } from '../artifacts/create.ts'
import { ARTIFACT_TEMPLATES } from '../artifacts/templates.ts'
import { type ChangeCheck, changeTool, type mayDo } from '../change-tool.ts'

/**
 * What the owner's Assistant can make and change on the Agents page by chatting: agents, skills (with their
 * versions), artifacts, knowledge and the Prebuilt library. Each change is a change tool (change-tool.ts): its card
 * shows the whole thing before anything is saved, the owner approves or declines it with a reason, and what is saved
 * is exactly what the card showed. `find-similar` comes first, so the Assistant offers to reuse or change what the
 * shop already has instead of making a near copy (VCOS's find_matching_skills, without an AI call).
 */

const db = () => getDb()
type Ctx = Parameters<typeof mayDo>[0]
const ADMINS_ONLY = 'Only owners and admins can change agents, skills and knowledge'
const userOf = (c: Ctx) => String(c.requestContext?.get('userId') ?? '') || null

/** "2026-12-05" → "5 Dec 2026", the day as the owner reads it. */
export const dayText = (day: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

/** Steps written as one block ("1. Ask… 2. Check…" or lines), one line each, for a card. */
const stepLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
const numbered = (steps: string[]) => steps.map((s, i) => `${i + 1}. ${s}`)
const listed = (items: string[], none = 'None') => items.join(', ') || none
/** A row only when the value changes: "When: old → new". */
const changed = (name: string, from: string, to: string | undefined) =>
  to !== undefined && to !== from ? [{ name, from, to }] : []
/** A prepared change as its check: the card, or why it can't happen. */
const toCheck = (ready: { error?: string; card?: ApprovalCard }): ChangeCheck =>
  ready.card ? { card: ready.card } : { error: ready.error ?? 'That can’t be done' }
const preview = (text: string, max = 600) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text)

// --- Where things open --------------------------------------------------------------------------

export const LINKS = {
  agent: (key: string) => `/agents/${key}`,
  skill: (id: string) => `/agents/skills/${id}`,
  artifact: (id: string) => `/agents/artifacts/${id}`,
  routine: (id: string) => `/routines/${id}`,
  knowledge: () => '/agents?tab=knowledge',
}
const made = (kind: MadeItem['kind'], name: string, link: string): { made: MadeItem; link: string } => ({
  made: { kind, name, link },
  link,
})

// --- Agents, by name or key ---------------------------------------------------------------------

/** "the Shop assistant", "sales" or "Returns helper": the agent the owner means, by key or name. */
const agentFor = (list: AgentRow[], ref: string) => {
  const want = ref.trim().toLowerCase()
  return list.find((a) => a.key === want || a.name.toLowerCase() === want)
}
const agentName = (list: AgentRow[], key: string) =>
  key === 'sales' ? 'customer chats' : key === 'assistant' ? 'you in Ask' : (agentFor(list, key)?.name ?? key)

/** The keys of the agents named, or the first name that isn't one. */
function agentKeys(list: AgentRow[], refs: string[]): { keys: string[] } | { error: string } {
  const keys: string[] = []
  for (const ref of refs) {
    const row = agentFor(list, ref)
    if (!row) return { error: `There is no agent called “${ref}”; find-similar lists them` }
    keys.push(row.key)
  }
  return { keys: [...new Set(keys)] }
}
const agentsField = z
  .array(z.string().trim().min(1).max(60))
  .min(1)
  .max(20)
  .describe(
    'Agents that follow it, by name or key: sales = customer chats (usual); assistant = you; or an agent the owner made',
  )

// --- Find what the shop already has -------------------------------------------------------------

const KINDS = ['agent', 'skill', 'routine', 'artifact', 'knowledge'] as const
type Kind = (typeof KINDS)[number]

const STOP = new Set(['the', 'and', 'for', 'with', 'when', 'that', 'this', 'from', 'about', 'customer', 'customers'])
/** Words to compare by: lower case, 3+ letters, plural and -ing endings off. */
const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3 && !STOP.has(w))
      .map((w) => w.replace(/(ing|es|s)$/, '')),
  )
/** How close an item is to what the owner asked for: shared words, those in its name counting double. */
export function closeness(asked: string, name: string, about: string) {
  const want = words(asked)
  let score = 0
  for (const w of words(name)) if (want.has(w)) score += 2
  for (const w of words(about)) if (want.has(w)) score += 1
  return score
}

type Candidate = { ref: string; name: string; about: string; on: boolean; link: string }

async function shopItems(kind: Kind): Promise<Candidate[]> {
  if (kind === 'agent') {
    return (await getAgents(db())).map((a) => ({
      ref: a.key,
      name: a.name,
      about: [a.job, a.topics].filter(Boolean).join(' · '),
      on: a.kind === 'owner' || a.status === 'live',
      link: LINKS.agent(a.key),
    }))
  }
  if (kind === 'skill') {
    const rows = await db()
      .select({ id: playbooks.id, name: playbooks.name, trigger: playbooks.trigger, enabled: playbooks.enabled })
      .from(playbooks)
    return rows.map((r) => ({ ref: r.name, name: r.name, about: r.trigger, on: r.enabled, link: LINKS.skill(r.id) }))
  }
  if (kind === 'routine') {
    const rows = await db().select().from(routines)
    return rows.map((r) => ({
      ref: r.id,
      name: r.name,
      about: `${describeTrigger(r.trigger)}. ${r.instructions.slice(0, 200)}`,
      on: r.enabled,
      link: LINKS.routine(r.id),
    }))
  }
  if (kind === 'artifact') {
    const rows = await db()
      .select({
        id: artifacts.id,
        key: artifacts.key,
        definition: artifacts.definition,
        draft: artifacts.draft,
        enabled: artifacts.enabled,
        skill: playbooks.name,
      })
      .from(artifacts)
      .leftJoin(playbooks, eq(playbooks.id, artifacts.playbookId))
    return rows.map((r) => ({
      ref: r.id,
      name: (r.definition ?? r.draft)?.title ?? r.key,
      about: r.skill ? `From the skill ${r.skill}` : r.key.replaceAll('_', ' '),
      on: r.enabled,
      link: LINKS.artifact(r.id),
    }))
  }
  const rows = await db()
    .select({
      id: knowledgeSources.id,
      title: knowledgeSources.title,
      start: sql<string>`left(${knowledgeSources.content}, 200)`,
      enabled: knowledgeSources.enabled,
    })
    .from(knowledgeSources)
  return rows.map((r) => ({ ref: r.id, name: r.title, about: r.start, on: r.enabled, link: LINKS.knowledge() }))
}

/** The Prebuilt library's agents, skills and routines not added yet; artifacts from its templates. */
async function prebuiltItems(kind: Kind) {
  if (kind === 'knowledge') return []
  if (kind === 'artifact') {
    const used = new Set((await db().select({ key: artifacts.key }).from(artifacts)).map((r) => r.key))
    return Object.entries(ARTIFACT_TEMPLATES)
      .filter(([key]) => !used.has(key))
      .map(([key, t]) => ({ key, name: t.name, about: t.definition.title }))
  }
  // The library loads the routine engine, which loads the assistant's tools: only when asked.
  const { listLibrary } = await import('../library/index.ts')
  return (await listLibrary())
    .filter((item) => item.kind === kind && !item.added)
    .map((item) => ({ key: item.key, name: item.name, about: item.does }))
}

const MATCHES = 3
const OTHERS = 15

export const findSimilar = createTool({
  id: 'find-similar',
  description:
    'Before making a new agent, skill, routine, artifact or knowledge entry, or to find one to change: the shop’s ' +
    'own that are close to what the owner asked for (with their name, what they do, on or off, and their page), and ' +
    'Prebuilt ones not added yet. Also how to refer to each one in a change.',
  inputSchema: z.object({
    kind: z.enum(KINDS),
    words: z.string().trim().min(2).max(300).describe('What the owner wants, in their words'),
  }),
  execute: async ({ kind, words: asked }) => {
    const [mine, prebuilt] = await Promise.all([shopItems(kind), prebuiltItems(kind)])
    const ranked = <T extends { name: string; about: string }>(list: T[]) =>
      list
        .map((item) => ({ item, score: closeness(asked, item.name, item.about) }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MATCHES)
        .map((r) => r.item)
    const yours = ranked(mine)
    return {
      yours,
      prebuilt: ranked(prebuilt),
      // Nothing shares a word: the rest by name, so a close one under other words ("refund" for "returns") shows.
      ...(yours.length === 0 && mine.length ? { otherNames: mine.slice(0, OTHERS).map((m) => m.name) } : {}),
      note:
        'If one of yours is close, ask the owner whether to change it instead (or add the Prebuilt one) before ' +
        'making a new one. `ref` is how a change names it.',
    }
  },
})

// --- Skills ---------------------------------------------------------------------------------------

const skillInput = z.object({
  name: z.string().describe('2–4 words, like "UPI payments"'),
  trigger: z.string().describe('When it applies, one line'),
  instructions: z.string().describe('3–6 numbered steps'),
  agents: agentsField.default(['sales']),
  until: endsOnField
    .optional()
    .describe(
      'Only when the owner says it ends ("until 5 Dec", "this week only"): its last day, YYYY-MM-DD in the shop’s ' +
        'timezone. After it no agent uses the skill. Leave out otherwise.',
    ),
})

async function checkAddSkill(input: z.infer<typeof skillInput>): Promise<ChangeCheck> {
  const parsed = playbookBody.pick({ name: true, trigger: true, instructions: true }).safeParse(input)
  if (!parsed.success) return { error: `Not a valid skill: ${parsed.error.issues[0]?.message}` }
  const taken = await skillNamed(db(), input.name)
  if (taken) return { error: `There is already a skill called “${taken.name}”: change it with update-skill` }
  if (input.until && ((await endsAtFor(db(), input.until))?.getTime() ?? 0) <= Date.now())
    return { error: `${dayText(input.until)} has passed; ask the owner for a later day` }
  const list = await getAgents(db())
  // The card can be built from the raw call, before the schema fills in the default.
  const keys = agentKeys(list, input.agents ?? ['sales'])
  if ('error' in keys) return keys
  return {
    card: {
      title: `Add the skill “${input.name.trim()}”?`,
      rows: [
        { name: 'When', to: input.trigger.trim() },
        { name: 'Used in', to: listed(keys.keys.map((k) => agentName(list, k))) },
        ...(input.until ? [{ name: 'Until', to: dayText(input.until) }] : []),
      ],
      notes: stepLines(input.instructions),
    },
  }
}

export const addSkill = changeTool({
  id: 'add-skill',
  page: '/agents?tab=skills',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Add a skill: steps an agent follows in a situation (from setup-for-country, or one the owner describes). Check ' +
    'find-similar first. Never write prices, discounts or promises of money back into it.',
  inputSchema: skillInput,
  check: checkAddSkill,
  execute: async (input) => {
    const checked = await checkAddSkill(input)
    if ('error' in checked) return { ok: false, error: checked.error }
    const keys = agentKeys(await getAgents(db()), input.agents)
    const [row] = await db()
      .insert(playbooks)
      .values({
        name: input.name.trim(),
        trigger: input.trigger.trim(),
        instructions: input.instructions.trim(),
        agents: 'keys' in keys ? keys.keys : ['sales'],
        enabled: true,
        endsAt: await endsAtFor(db(), input.until ?? null),
      })
      .returning({ id: playbooks.id, name: playbooks.name })
    if (!row) return { ok: false, error: 'Could not save the skill' }
    return {
      ok: true,
      done: `Added the skill “${row.name}”. It applies from the next chat${input.until ? ` until ${dayText(input.until)}` : ''}.`,
      ...made('skill', row.name, LINKS.skill(row.id)),
    }
  },
})

const skillRef = z.string().trim().min(1).max(80).describe('The skill’s current name')

const updateSkillInput = z.object({
  skill: skillRef,
  name: z.string().trim().min(1).max(80).optional(),
  when: z.string().trim().min(3).max(500).optional().describe('When it applies, one line'),
  steps: z.string().trim().min(3).max(1500).optional().describe('All its steps, numbered (they replace the old ones)'),
  agents: agentsField.optional().describe('Replaces who follows it'),
  on: z.boolean().optional(),
  until: endsOnField.optional().describe('Its last day, YYYY-MM-DD; null to keep it with no end'),
})

async function prepareSkillUpdate(input: z.infer<typeof updateSkillInput>) {
  const row = await skillNamed(db(), input.skill)
  if (!row) return { error: `There is no skill called “${input.skill}”; find-similar lists them` }
  if (input.name && input.name.toLowerCase() !== row.name.toLowerCase() && (await skillNamed(db(), input.name)))
    return { error: `There is already a skill called “${input.name}”` }
  const words = playbookBody.pick({ name: true, trigger: true, instructions: true }).safeParse({
    name: input.name ?? row.name,
    trigger: input.when ?? row.trigger,
    instructions: input.steps ?? row.instructions,
  })
  if (!words.success) return { error: `Not a valid skill: ${words.error.issues[0]?.message}` }
  // A skill added from a file goes on only once its tests pass, as on its page.
  if (input.on && !row.enabled && row.needsTests)
    return { error: `“${row.name}” turns on only once its tests pass: send the owner to ${LINKS.skill(row.id)}` }
  if (input.until && ((await endsAtFor(db(), input.until))?.getTime() ?? 0) <= Date.now())
    return { error: `${dayText(input.until)} has passed; ask the owner for a later day` }
  const list = await getAgents(db())
  const keys = input.agents ? agentKeys(list, input.agents) : { keys: row.agents }
  if ('error' in keys) return keys
  const who = (ks: string[]) =>
    listed(
      ks.map((k) => agentName(list, k)),
      'No agent',
    )
  const card: ApprovalCard = {
    title: `Change the skill “${row.name}”?`,
    link: LINKS.skill(row.id),
    undo: 'yes',
    rows: [
      ...changed('Name', row.name, input.name),
      ...changed('When', row.trigger, input.when),
      ...changed('Used in', who(row.agents), input.agents && who(keys.keys)),
      ...changed('On', row.enabled ? 'On' : 'Off', input.on === undefined ? undefined : input.on ? 'On' : 'Off'),
      ...(input.until !== undefined ? [{ name: 'Until', to: input.until ? dayText(input.until) : 'No end' }] : []),
    ],
    notes: input.steps && input.steps !== row.instructions ? ['New steps:', ...stepLines(input.steps)] : [],
  }
  if (!card.rows?.length && !card.notes?.length) return { error: 'Nothing to change' }
  return { row, keys: keys.keys, card }
}

export const updateSkill = changeTool({
  id: 'update-skill',
  page: '/agents?tab=skills',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Change a skill: rename it, when it applies, its steps, which agents follow it, on or off, or its end day. ' +
    'Only the fields given change. Every save is a version the owner can go back to.',
  inputSchema: updateSkillInput,
  check: async (input) => {
    const ready = await prepareSkillUpdate(input)
    return toCheck(ready)
  },
  execute: async (input) => {
    const ready = await prepareSkillUpdate(input)
    if ('error' in ready) return { ok: false, error: ready.error }
    const [row] = await db()
      .update(playbooks)
      .set({
        ...(input.name && { name: input.name }),
        ...(input.when && { trigger: input.when }),
        ...(input.steps && { instructions: input.steps }),
        ...(input.agents && { agents: ready.keys }),
        ...(input.on !== undefined && { enabled: input.on }),
        ...(input.until !== undefined && { endsAt: await endsAtFor(db(), input.until) }),
        updatedAt: new Date(),
      })
      .where(eq(playbooks.id, ready.row.id))
      .returning({ id: playbooks.id, name: playbooks.name })
    if (!row) return { ok: false, error: 'That skill is gone' }
    return { ok: true, done: `Saved “${row.name}”.`, ...made('skill', row.name, LINKS.skill(row.id)) }
  },
})

export const removeSkill = changeTool({
  id: 'remove-skill',
  page: '/agents?tab=skills',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description: 'Remove a skill the owner no longer wants. Undo on the Changes page brings it back.',
  inputSchema: z.object({ skill: skillRef }),
  check: async ({ skill }) => {
    const row = await skillNamed(db(), skill)
    if (!row) return { error: `There is no skill called “${skill}”; find-similar lists them` }
    const list = await getAgents(db())
    return {
      card: {
        title: `Remove the skill “${row.name}”?`,
        link: LINKS.skill(row.id),
        risk: 'medium',
        undo: 'yes',
        rows: [
          {
            name: 'Used in',
            to: listed(
              row.agents.map((k) => agentName(list, k)),
              'No agent',
            ),
          },
        ],
      },
    }
  },
  execute: async ({ skill }) => {
    const row = await skillNamed(db(), skill)
    if (!row) return { ok: false, error: `There is no skill called “${skill}”` }
    await db().delete(playbooks).where(eq(playbooks.id, row.id))
    return { ok: true, done: `Removed “${row.name}”.` }
  },
})

export const skillVersions = createTool({
  id: 'skill-versions',
  description:
    'A skill’s saved versions, newest first: its words then, who saved it, and how chats went while it was in use ' +
    '(times followed, orders within a week, handed to the team). Read before putting an earlier version back.',
  inputSchema: z.object({ skill: skillRef }),
  execute: async ({ skill }) => {
    const row = await skillNamed(db(), skill)
    if (!row) return { error: `There is no skill called “${skill}”` }
    const versions = await playbookHistory(db(), row.id)
    return {
      skill: row.name,
      link: LINKS.skill(row.id),
      versions: versions.map((v) => ({
        version: v.version,
        current: v.current,
        savedAt: v.createdAt,
        by: v.by,
        when: v.trigger,
        steps: v.instructions,
        followed: v.runs,
        ordered: v.bought,
        handedOver: v.handedOver,
      })),
    }
  },
})

async function prepareRestore({ skill, version }: { skill: string; version: number }) {
  const row = await skillNamed(db(), skill)
  if (!row) return { error: `There is no skill called “${skill}”` }
  const versions = await playbookHistory(db(), row.id)
  const target = versions.find((v) => v.version === version)
  if (!target) return { error: `“${row.name}” has versions ${versions.map((v) => v.version).join(', ') || 'none'}` }
  if (target.current) return { error: `Version ${version} is the one in use` }
  const card: ApprovalCard = {
    title: `Put “${row.name}” back to version ${version}?`,
    link: LINKS.skill(row.id),
    undo: 'yes',
    rows: [...changed('Name', row.name, target.name), ...changed('When', row.trigger, target.trigger)],
    notes: target.instructions !== row.instructions ? ['Steps then:', ...stepLines(target.instructions)] : [],
  }
  return { row, target, card }
}

export const restoreSkill = changeTool({
  id: 'restore-skill-version',
  page: '/agents?tab=skills',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Put a skill back to an earlier version (its number from skill-versions). It is saved as the newest version, so ' +
    'it can be undone too.',
  inputSchema: z.object({ skill: skillRef, version: z.number().int().min(1) }),
  check: async (input) => {
    const ready = await prepareRestore(input)
    return toCheck(ready)
  },
  execute: async (input) => {
    const ready = await prepareRestore(input)
    if ('error' in ready) return { ok: false, error: ready.error }
    const row = await restorePlaybookVersion(db(), ready.row.id, ready.target.id)
    if (!row) return { ok: false, error: 'That version could not be put back' }
    return {
      ok: true,
      done: `“${row.name}” is back to version ${input.version}.`,
      ...made('skill', row.name, LINKS.skill(row.id)),
    }
  },
})

// --- Agents ---------------------------------------------------------------------------------------

const GROUP_IDS = CUSTOMER_TOOL_GROUPS.map((g) => g.id) as [CustomerToolGroup, ...CustomerToolGroup[]]
const groupLabels = (ids: CustomerToolGroup[]) =>
  listed(CUSTOMER_TOOL_GROUPS.filter((g) => ids.includes(g.id)).map((g) => g.label))

const newSkill = z.object({
  name: z.string().trim().min(3).max(80),
  when: z.string().trim().min(5).max(300).describe('When it applies'),
  steps: z.string().trim().min(10).max(1500).describe('Numbered steps in plain words'),
})

const createAgentInput = newAgentFields.extend({
  icon: z.enum(AGENT_ICONS).default('bot').describe('The line icon that says what it does'),
  job: newAgentFields.shape.job.describe('One line on what it does'),
  kind: newAgentFields.shape.kind.describe(
    'customer: talks to customers (starts as a draft); owner: works for the team',
  ),
  topics: newAgentFields.shape.topics.describe(
    'Customer agents: the messages it takes, in the owner’s words ("Wholesale and bulk orders")',
  ),
  steps: newAgentFields.shape.steps.describe('What it does, one short step a line, in order'),
  handOver: newAgentFields.shape.handOver.describe('Customer agents: when it hands the chat to the team'),
  neverRules: newAgentFields.shape.neverRules.describe('Customer agents: what it must never say or do'),
  toolGroups: z
    .array(z.enum(GROUP_IDS))
    .max(GROUP_IDS.length)
    .optional()
    .describe(
      `Customer agents: what it may use (the fewest its job needs). ${CUSTOMER_TOOL_GROUPS.map((g) => `${g.id}: ${g.label}`).join('; ')}`,
    ),
  skills: z
    .array(z.string().trim().min(1).max(80))
    .max(10)
    .default([])
    .describe('The shop’s skills to attach, by name'),
  newSkills: z.array(newSkill).max(3).default([]).describe('Only for a procedure none of the shop’s skills covers'),
})
type CreateAgentInput = z.input<typeof createAgentInput>

async function prepareAgent(raw: CreateAgentInput) {
  const parsed = createAgentInput.safeParse(raw)
  if (!parsed.success) return { error: z.prettifyError(parsed.error) }
  const input = parsed.data
  const fields = createAgentBody.safeParse(input)
  if (!fields.success) return { error: fields.error.issues[0]?.message ?? 'Not a valid agent' }
  const list = await getAgents(db())
  const same = agentFor(list, input.name)
  if (same) return { error: `There is already an agent called “${same.name}”: change it with change-agent` }
  for (const name of input.skills)
    if (!(await skillNamed(db(), name))) return { error: `There is no skill called “${name}”; find-similar lists them` }
  for (const s of input.newSkills)
    if (await skillNamed(db(), s.name)) return { error: `There is already a skill called “${s.name}”: attach it` }
  const customer = input.kind === 'customer'
  const toolGroups = customer ? (input.toolGroups ?? DEFAULT_CUSTOMER_TOOL_GROUPS) : []
  const card: ApprovalCard = {
    title: `Make the agent “${input.name}”?`,
    rows: [
      { name: 'Talks to', to: customer ? 'Customers' : 'Your team' },
      ...(input.job ? [{ name: 'Job', to: input.job }] : []),
      ...(customer ? [{ name: 'Steps in for', to: input.topics }] : []),
      ...(customer ? [{ name: 'May use', to: groupLabels(toolGroups) }] : []),
      ...(input.skills.length ? [{ name: 'Skills', to: listed(input.skills) }] : []),
      ...input.newSkills.map((s) => ({ name: `New skill “${s.name}”`, to: s.when })),
      ...(customer && input.handOver.length ? [{ name: 'Hands over when', to: input.handOver.join('; ') }] : []),
      ...(customer && input.neverRules.length ? [{ name: 'Never', to: input.neverRules.join('; ') }] : []),
    ],
    notes: [
      ...numbered(input.steps),
      ...(customer ? ['Starts as a draft: it takes no chats until you try it and put it live.'] : []),
    ],
  }
  return { input: { ...input, toolGroups }, card }
}

export const createAgentTool = changeTool({
  id: 'create-agent',
  page: '/agents',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Make a new agent: one that talks to customers about some kinds of messages (it starts as a draft), or one that ' +
    'works for the team (a specialist you can hand tasks to). Its name, job, steps, and for a customer agent when it ' +
    'steps in, what it may use, when it hands over and what it never does; plus skills to attach or write. Check ' +
    'find-similar first. Never give it money powers: refunds and payments always wait for the owner.',
  inputSchema: createAgentInput,
  check: async (input) => {
    const ready = await prepareAgent(input)
    return toCheck(ready)
  },
  execute: async (raw) => {
    const ready = await prepareAgent(raw)
    if ('error' in ready) return { ok: false, error: ready.error }
    const { input } = ready
    const row = await createAgent(db(), {
      name: input.name,
      icon: input.icon,
      job: input.job,
      steps: input.steps,
      kind: input.kind,
      topics: input.topics,
      handOver: input.handOver,
      neverRules: input.neverRules,
      toolGroups: input.toolGroups,
    })
    for (const name of input.skills) await attachSkill(db(), row.key, name)
    for (const s of input.newSkills) await addAgentSkill(db(), row.key, s)
    const draft = row.status === 'draft'
    return {
      ok: true,
      done: `Made “${row.name}”.${draft ? ' It is a draft: try it on its page, then put it live.' : ''}`,
      ...made('agent', row.name, LINKS.agent(row.key)),
    }
  },
})

const changeAgentInput = z.object({
  agent: z.string().trim().min(1).max(60).describe('Its name or key'),
  name: newAgentFields.shape.name.optional(),
  job: newAgentFields.shape.job.unwrap().optional(),
  topics: newAgentFields.shape.topics.unwrap().min(3).optional().describe('Customer agents: the messages it takes'),
  steps: newAgentFields.shape.steps.unwrap().min(1).optional().describe('All its steps (they replace the old ones)'),
  handOver: newAgentFields.shape.handOver.unwrap().optional().describe('Customer agents: replaces the list'),
  neverRules: newAgentFields.shape.neverRules.unwrap().optional().describe('Customer agents: replaces the list'),
  toolGroups: z.array(z.enum(GROUP_IDS)).max(GROUP_IDS.length).optional().describe('Customer agents: replaces the set'),
  attach: z.array(z.string().trim().min(1).max(80)).max(10).optional().describe('Skills to attach, by name'),
  detach: z.array(z.string().trim().min(1).max(80)).max(10).optional().describe('Skills to take off it, by name'),
})
type ChangeAgentInput = z.infer<typeof changeAgentInput>
const CUSTOMER_ONLY = ['topics', 'handOver', 'neverRules', 'toolGroups'] as const

async function prepareAgentChange(input: ChangeAgentInput) {
  const list = await getAgents(db())
  const row = agentFor(list, input.agent)
  if (!row) return { error: `There is no agent called “${input.agent}”; find-similar lists them` }
  const builtIn = row.builtIn || isBuiltInAgent(row.key)
  if (builtIn && (input.name || input.job || CUSTOMER_ONLY.some((k) => input[k])))
    return {
      error: `${row.name} is built in: only its steps and skills change here; the rest on ${LINKS.agent(row.key)}`,
    }
  if (row.kind !== 'customer' && CUSTOMER_ONLY.some((k) => input[k]))
    return {
      error: `${row.name} works for the team: when it steps in, hands over, its tools and never rules are for agents that talk to customers`,
    }
  if (input.name && agentFor(list, input.name) && agentFor(list, input.name)?.key !== row.key)
    return { error: `There is already an agent called “${input.name}”` }
  for (const name of [...(input.attach ?? []), ...(input.detach ?? [])])
    if (!(await skillNamed(db(), name))) return { error: `There is no skill called “${name}”` }
  const lines = (items: string[]) => items.join('; ') || 'None'
  const card: ApprovalCard = {
    title: `Change the agent “${row.name}”?`,
    link: LINKS.agent(row.key),
    rows: [
      ...changed('Name', row.name, input.name),
      ...changed('Job', row.job, input.job),
      ...changed('Steps in for', row.topics, input.topics),
      ...changed('May use', groupLabels(row.toolGroups), input.toolGroups && groupLabels(input.toolGroups)),
      ...changed('Hands over when', lines(row.handOver), input.handOver && lines(input.handOver)),
      ...changed('Never', lines(row.neverRules), input.neverRules && lines(input.neverRules)),
      ...(input.attach?.length ? [{ name: 'Attach skills', to: listed(input.attach) }] : []),
      ...(input.detach?.length ? [{ name: 'Take off skills', to: listed(input.detach) }] : []),
    ],
    notes: input.steps ? ['New steps:', ...numbered(input.steps)] : [],
  }
  if (!card.rows?.length && !card.notes?.length) return { error: 'Nothing to change' }
  return { row, card }
}

export const changeAgentTool = changeTool({
  id: 'change-agent',
  page: '/agents',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Change an agent: its name, job, steps, and for one that talks to customers when it steps in, what it may use, ' +
    'when it hands over and its never rules; attach or take off skills. Only the fields given change. Putting a ' +
    'customer agent live happens on its page, after its tests.',
  inputSchema: changeAgentInput,
  check: async (input) => {
    const ready = await prepareAgentChange(input)
    return toCheck(ready)
  },
  execute: async (input) => {
    const ready = await prepareAgentChange(input)
    if ('error' in ready) return { ok: false, error: ready.error }
    const { agent: _, attach = [], detach = [], ...fields } = input
    const values: Parameters<typeof saveAgent>[2] = {}
    for (const [key, value] of Object.entries(fields) as [keyof typeof fields, never][])
      if (value !== undefined) values[key] = value
    if (Object.keys(values).length) await saveAgent(db(), ready.row.key, values)
    for (const name of attach) await attachSkill(db(), ready.row.key, name)
    for (const name of detach) await detachSkill(db(), ready.row.key, name)
    const name = input.name ?? ready.row.name
    return { ok: true, done: `Saved “${name}”.`, ...made('agent', name, LINKS.agent(ready.row.key)) }
  },
})

// --- Artifacts ------------------------------------------------------------------------------------

const artifactInput = z.object({
  skill: z.string().trim().min(1).max(80).optional().describe('Draft it from this skill (its name)'),
  words: z.string().trim().min(10).max(1000).optional().describe('Or from one line on what the customer taps through'),
})

async function prepareArtifact(input: z.infer<typeof artifactInput>) {
  if (Boolean(input.skill) === Boolean(input.words)) return { error: 'Give a skill or a line of words, not both' }
  const skill = input.skill ? await skillNamed(db(), input.skill) : undefined
  if (input.skill && !skill) return { error: `There is no skill called “${input.skill}”; find-similar lists them` }
  if (skill) {
    const [has] = await db()
      .select({ id: artifacts.id, key: artifacts.key })
      .from(artifacts)
      .where(eq(artifacts.playbookId, skill.id))
    if (has) return { error: `“${skill.name}” already has an artifact; change it on ${LINKS.artifact(has.id)}` }
  }
  const card: ApprovalCard = {
    title: skill ? `Draft an artifact from “${skill.name}”?` : 'Draft an artifact?',
    rows: [{ name: 'From', to: skill ? `The skill “${skill.name}”` : (input.words ?? '') }],
    notes: [
      'The AI drafts the taps (one small AI cost). You check and approve them on its page before customers get it.',
    ],
  }
  return { skill, card }
}

export const createArtifactTool = changeTool({
  id: 'create-artifact',
  page: '/agents?tab=artifacts',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Draft an artifact: a job a customer finishes by tapping inside the chat (a return, a booking), from one of the ' +
    'shop’s skills or a line of words. It is a draft until the owner approves it on its page. Check find-similar first.',
  inputSchema: artifactInput,
  check: async (input) => {
    const ready = await prepareArtifact(input)
    return toCheck(ready)
  },
  execute: async (input) => {
    const ready = await prepareArtifact(input)
    if ('error' in ready) return { ok: false, error: ready.error }
    try {
      const row = await draftNewArtifact(db(), ready.skill ? { skill: ready.skill } : { words: input.words ?? '' })
      const name = row.draft?.title ?? row.key
      const question = row.draftNotes?.question?.text
      return {
        ok: true,
        done: `Drafted “${name}”. Check and approve it on its page.${question ? ` It asks: ${question}` : ''}`,
        ...made('artifact', name, LINKS.artifact(row.id)),
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'The draft didn’t work' }
    }
  },
})

// --- Knowledge ------------------------------------------------------------------------------------

const knowledgeInput = knowledgeTextBody.extend({
  title: knowledgeTextBody.shape.title.describe('A short name, like "Returns policy"'),
  content: knowledgeTextBody.shape.content.describe('The text the AI reads, in the owner’s words'),
  endsOn: knowledgeTextBody.shape.endsOn.describe('Only when it stops applying: its last day, YYYY-MM-DD'),
})

async function checkAddKnowledge(input: z.infer<typeof knowledgeInput>): Promise<ChangeCheck> {
  const parsed = knowledgeTextBody.safeParse(input)
  if (!parsed.success) return { error: z.prettifyError(parsed.error) }
  const [same] = await db()
    .select({ id: knowledgeSources.id })
    .from(knowledgeSources)
    .where(sql`lower(${knowledgeSources.title}) = lower(${parsed.data.title})`)
  if (same)
    return { error: `There is already “${parsed.data.title}” (ref ${same.id}): change it with update-knowledge` }
  return {
    card: {
      title: `Add “${parsed.data.title}” to what the AI knows?`,
      link: LINKS.knowledge(),
      rows: input.endsOn ? [{ name: 'Until', to: dayText(input.endsOn) }] : [],
      notes: [preview(parsed.data.content)],
    },
  }
}

export const addKnowledge = changeTool({
  id: 'add-knowledge',
  page: '/agents?tab=knowledge',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Add something the AI should know when it answers (a policy, sizes, delivery areas, store hours), as a title ' +
    'and text. Facts go here; steps to follow go in a skill.',
  inputSchema: knowledgeInput,
  check: checkAddKnowledge,
  execute: async (input, context) => {
    const checked = await checkAddKnowledge(input)
    if ('error' in checked) return { ok: false, error: checked.error }
    const row = await saveKnowledge(db(), {
      kind: 'text',
      title: input.title.trim(),
      content: input.content.trim(),
      endsAt: await endsAtFor(db(), input.endsOn ?? null),
      createdByUserId: userOf(context),
    })
    return { ok: true, done: `Added “${row.title}”.`, ...made('knowledge', row.title, LINKS.knowledge()) }
  },
})

const updateKnowledgeInput = updateKnowledgeBody.pick({ title: true, content: true }).extend({
  id: z.uuid().describe('Its ref from find-similar'),
  content: updateKnowledgeBody.shape.content.describe('All its text (it replaces the old text)'),
  on: z.boolean().optional().describe('Off: the AI stops using it'),
})

async function prepareKnowledgeUpdate(input: z.infer<typeof updateKnowledgeInput>) {
  const [row] = await db().select().from(knowledgeSources).where(eq(knowledgeSources.id, input.id))
  if (!row) return { error: 'There is no such knowledge entry; find-similar lists them' }
  const card: ApprovalCard = {
    title: `Change “${row.title}”?`,
    link: LINKS.knowledge(),
    undo: 'yes',
    rows: [
      ...changed('Title', row.title, input.title),
      ...changed('On', row.enabled ? 'On' : 'Off', input.on === undefined ? undefined : input.on ? 'On' : 'Off'),
    ],
    notes: input.content !== undefined && input.content !== row.content ? ['New text:', preview(input.content)] : [],
  }
  if (!card.rows?.length && !card.notes?.length) return { error: 'Nothing to change' }
  return { row, card }
}

export const updateKnowledge = changeTool({
  id: 'update-knowledge',
  page: '/agents?tab=knowledge',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Change a knowledge entry: its title, its text (all of it), or turn it off. Only the fields given change.',
  inputSchema: updateKnowledgeInput,
  check: async (input) => {
    const ready = await prepareKnowledgeUpdate(input)
    return toCheck(ready)
  },
  execute: async (input) => {
    const ready = await prepareKnowledgeUpdate(input)
    if ('error' in ready) return { ok: false, error: ready.error }
    const [row] = await db()
      .update(knowledgeSources)
      .set({
        ...(input.title !== undefined && { title: input.title }),
        ...(input.content !== undefined && { content: input.content, error: null }),
        ...(input.on !== undefined && { enabled: input.on }),
      })
      .where(eq(knowledgeSources.id, input.id))
      .returning()
    if (!row) return { ok: false, error: 'That entry is gone' }
    if (input.content !== undefined || input.title !== undefined)
      await rebuildChunks(db(), row.id, row.content, row.title)
    return { ok: true, done: `Saved “${row.title}”.`, ...made('knowledge', row.title, LINKS.knowledge()) }
  },
})

// --- The Prebuilt library -------------------------------------------------------------------------

async function prepareFromLibrary(key: string) {
  const { listLibrary } = await import('../library/index.ts')
  const item = (await listLibrary()).find((i) => i.key === key)
  if (!item) return { error: 'There is no such Prebuilt entry; find-similar lists them' }
  if (item.added) return { error: `“${item.name}” is already added: change it instead` }
  const card: ApprovalCard = {
    title: `Add “${item.name}” from Prebuilt?`,
    link: '/agents?view=browse',
    rows: [
      { name: 'Does', to: item.does },
      ...(item.kind === 'agent' ? [{ name: 'May use', to: listed(item.uses.map((u) => u.label)) }] : []),
      ...item.needs.filter((n) => !n.met).map((n) => ({ name: 'Needs', to: n.label })),
    ],
    notes: [
      ...numbered(item.steps),
      ...(item.kind === 'agent' ? ['Starts as a draft with its tests: it goes live once they pass.'] : []),
    ],
  }
  return { item, card }
}

export const addFromLibraryTool = changeTool({
  id: 'add-prebuilt',
  page: '/agents',
  permission: ['update', 'Workspace'],
  refused: ADMINS_ONLY,
  description:
    'Add a ready-made agent, skill or routine from the Prebuilt library (its key from find-similar) as it is; ' +
    'change it after if the owner wants.',
  inputSchema: z.object({ key: z.string().trim().min(1).max(80) }),
  check: async ({ key }) => {
    const ready = await prepareFromLibrary(key)
    return toCheck(ready)
  },
  execute: async ({ key }, context) => {
    const ready = await prepareFromLibrary(key)
    if ('error' in ready) return { ok: false, error: ready.error }
    const { addFromLibrary } = await import('../library/index.ts')
    const added = await addFromLibrary(key, userOf(context) ?? '')
    if (!added) return { ok: false, error: 'Could not add it' }
    const { name } = ready.item
    const link =
      added.kind === 'agent'
        ? LINKS.agent(added.id)
        : added.kind === 'skill'
          ? LINKS.skill(added.id)
          : LINKS.routine(added.id)
    return { ok: true, done: `Added “${name}”.`, ...made(added.kind, name, link) }
  },
})

/** The Agents page's change tools, by the names the Assistant and its plans know them by. */
export const buildChangeTools = {
  addSkill,
  updateSkill,
  removeSkill,
  restoreSkill,
  createAgent: createAgentTool,
  changeAgent: changeAgentTool,
  createArtifact: createArtifactTool,
  addKnowledge,
  updateKnowledge,
  addPrebuilt: addFromLibraryTool,
}
export const buildReadTools = { findSimilar, skillVersions }
