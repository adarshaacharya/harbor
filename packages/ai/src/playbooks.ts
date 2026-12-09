import {
  and,
  asc,
  type Db,
  eq,
  getDb,
  inArray,
  knowledgeSources,
  playbookRuns,
  playbooks,
  skillInForce,
  skillVersions,
} from '@harbor/db'
import type { AgentId } from '@harbor/shared'
import { createSkill } from '@mastra/core/skills'
import { systemNote } from './tools.ts'

/** Skill names must be slugs: "Late delivery complaint" becomes "late-delivery-complaint". */
function slug(name: string) {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'playbook'
  )
}

/** The shop's playbooks in force (on, not ended) with the skill name each one gets (suffixed when two names collide). */
export async function playbookList(db: Db) {
  const rows = await db
    .select({
      id: playbooks.id,
      name: playbooks.name,
      trigger: playbooks.trigger,
      instructions: playbooks.instructions,
      agents: playbooks.agents,
      checks: playbooks.checks,
      uses: playbooks.uses,
      handOver: playbooks.handOver,
      tone: playbooks.tone,
    })
    .from(playbooks)
    .where(skillInForce)
    .orderBy(asc(playbooks.createdAt))
    .limit(50)
  const used = new Set<string>()
  return rows.map((p) => {
    let skill = slug(p.name)
    for (let n = 2; used.has(skill); n++) skill = `${slug(p.name)}-${n}`
    used.add(skill)
    return { ...p, skill }
  })
}

/**
 * A suggested skill or knowledge, used for one test run only ("Try it" on a suggestion): it changes the skill or
 * knowledge it names (`replaces`), or comes on top. Nothing is saved.
 */
export type TrialChange = {
  /** 'agent': an agent's steps being checked before they're saved ("Check first"); `name` is its key. */
  kind: 'skill' | 'knowledge' | 'agent'
  name: string
  trigger?: string
  content: string
  /** The playbook (skill) or knowledge source it changes. */
  replaces?: string | null
  /** An agent's new steps and hand-over reasons, in place of its saved ones. */
  steps?: string[]
  handOver?: string[]
}

/**
 * The shop's playbooks as Mastra agent skills: the model sees each name and when to use it, and loads the steps
 * with the skill tool when a chat matches. Read per run, so edits apply to the next reply. A trial skill changes
 * the one it replaces, or is added.
 */
export async function playbookSkills(agent: AgentId = 'sales', trial?: TrialChange, also: AgentId[] = []) {
  const list = (await playbookList(getDb())).filter((p) => [agent, ...also].some((a) => p.agents.includes(a)))
  const skill = trial?.kind === 'skill' ? trial : undefined
  const changed = list.map((p) =>
    skill && p.id === skill.replaces ? { ...p, trigger: skill.trigger ?? p.trigger, instructions: skill.content } : p,
  )
  if (skill && !list.some((p) => p.id === skill.replaces))
    changed.push({
      id: 'trial',
      name: skill.name,
      skill: slug(skill.name),
      trigger: skill.trigger ?? '',
      instructions: skill.content,
      agents: [agent],
      checks: [],
      uses: [],
      handOver: [],
      tone: '',
    })
  const read = await usedKnowledge(changed.flatMap((p) => p.uses))
  return changed.map((p) =>
    createSkill({
      name: p.skill,
      description: `${p.name}. Use when: ${p.trigger}`,
      instructions: skillText(p, read),
      metadata: { playbookId: p.id },
    }),
  )
}

/** The most of one knowledge entry a skill carries; longer ones are cut (the AI can still search knowledge). */
const MAX_USED_CHARS = 3000

/** The knowledge entries skills read, by id, when on. */
async function usedKnowledge(ids: string[]) {
  if (!ids.length) return new Map<string, { title: string; content: string }>()
  const rows = await getDb()
    .select({ id: knowledgeSources.id, title: knowledgeSources.title, content: knowledgeSources.content })
    .from(knowledgeSources)
    .where(and(inArray(knowledgeSources.id, [...new Set(ids)]), eq(knowledgeSources.enabled, true)))
  return new Map(rows.map((r) => [r.id, { title: r.title, content: r.content.slice(0, MAX_USED_CHARS) }]))
}

/** A skill's steps as the AI loads them: its words, then its tone, when to hand over, and the knowledge it reads. */
export function skillText(
  p: { instructions: string; tone: string; handOver: string[]; uses: string[] },
  read: Map<string, { title: string; content: string }>,
) {
  const used = p.uses.flatMap((id) => {
    const k = read.get(id)
    return k ? [`### ${k.title}\n${k.content}`] : []
  })
  return [
    p.instructions,
    p.tone && `Tone while following this: ${p.tone}`,
    p.handOver.length > 0 &&
      `Hand the chat to the team (handover-to-human) when:\n${p.handOver.map((l) => `- ${l}`).join('\n')}`,
    used.length > 0 && `The shop's own words to answer from:\n\n${used.join('\n\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

type StepWithCalls = { toolCalls: { payload?: { toolName?: string; args?: unknown } }[] }

/** Records each playbook the AI activated in a reply, for the team's chat note and the playbook stats. */
export async function recordPlaybookRuns(db: Db, conversationId: string, steps: StepWithCalls[]) {
  const activated = new Set(
    steps
      .flatMap((s) => s.toolCalls)
      .filter((c) => c.payload?.toolName === 'skill')
      .map((c) => String((c.payload?.args as { name?: unknown } | undefined)?.name ?? '')),
  )
  if (activated.size === 0) return
  const used = (await playbookList(db)).filter((p) => activated.has(p.skill) || activated.has(p.name))
  const versions = await skillVersions(
    db,
    used.map((p) => p.id),
  )
  for (const p of used) {
    await db.insert(playbookRuns).values({ playbookId: p.id, conversationId })
    // The version it followed, so a reply can be traced to the words in force (each version's numbers come from its time).
    await systemNote(conversationId, `Following “${p.name}” · v${versions.get(p.id)?.version ?? 1}`)
  }
}
