import { agents, createAgent, getDb, getWorkspace, isNotNull, ne, playbooks, routines, sql, testChats } from '@harbor/db'
import {
  CUSTOMER_TOOL_GROUPS,
  countryPack,
  goLiveReady,
  LIBRARY_NEEDS,
  type LibraryAdded,
  type LibraryItem,
  type LibraryNeed,
  MAX_TEST_CHATS,
  type PackSkill,
} from '@harbor/shared'
import { addRoutineFromTemplate } from '../routines/run.ts'
import { findTemplate } from '../routines/templates.ts'
import {
  LIBRARY_AGENTS,
  LIBRARY_ROUTINES,
  LIBRARY_SKILLS,
  type LibraryTest,
  PACK_SKILLS,
  type SkillEntry,
} from './catalogue.ts'

export { LIBRARY_AGENTS, LIBRARY_ROUTINES, LIBRARY_SKILLS, PACK_SKILLS } from './catalogue.ts'

type ShopSkill = SkillEntry & { usualIn: string | null }

/**
 * The skills a shop sees: the ones for shops anywhere, then the country pack's usual where it is (those from a
 * region or country say where).
 */
function skillsFor(country: string | null): ShopSkill[] {
  const pack = countryPack(country)
  const place = pack.places.at(-1) ?? null
  const global = new Set(countryPack(null).skills.map((s) => s.name))
  const fromPack = pack.skills.flatMap((skill: PackSkill) => {
    const shown = PACK_SKILLS[skill.name]
    if (!shown) return []
    return [{ ...shown, ...skill, kind: 'skill' as const, usualIn: global.has(skill.name) ? null : place }]
  })
  return [...LIBRARY_SKILLS.map((s) => ({ ...s, usualIn: null })), ...fromPack]
}

/** "1. Ask…\n2. Check…" or plain sentences, as one step a line. */
const stepsOf = (text: string) =>
  text
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)
    .map((line) => line.replace(/^\s*(\d+[.)]|-)\s*/, '').trim())
    .filter(Boolean)

/**
 * Which needs the shop meets now: a channel connected, a courier, a way to get paid, a service to book, a page
 * about its shops (its title names stores, branches or outlets).
 */
async function needsMet(): Promise<Record<LibraryNeed, boolean>> {
  const { rows } = await getDb().execute<Record<LibraryNeed, boolean>>(sql`select
    exists (select 1 from inboxes where channel = 'whatsapp' and config->>'disconnectedAt' is null) as whatsapp,
    exists (select 1 from inboxes where channel = 'instagram' and config->>'disconnectedAt' is null) as instagram,
    exists (select 1 from courier_accounts where enabled) as courier,
    exists (select 1 from payment_methods where enabled)
      or exists (select 1 from payment_providers where enabled) as payment,
    exists (select 1 from products where duration_minutes is not null and active) as services,
    exists (select 1 from knowledge_sources where title ~* '(store|shop|branch|outlet|location|showroom)s?\\M') as stores`)
  return (
    rows[0] ?? { whatsapp: false, instagram: false, courier: false, payment: false, services: false, stores: false }
  )
}

const needsOf = (list: LibraryNeed[] | undefined, met: Record<LibraryNeed, boolean>) =>
  (list ?? []).map((need) => ({ need, ...LIBRARY_NEEDS[need], met: met[need] }))

/** What the shop already added from the Library, by kind and entry key: the agent's key, the skill's or routine's id. */
async function addedIds() {
  const db = getDb()
  const [agentRows, skillRows, routineRows] = await Promise.all([
    db.select({ key: agents.key, template: agents.templateKey }).from(agents).where(isNotNull(agents.templateKey)),
    db
      .select({ id: playbooks.id, template: playbooks.templateKey })
      .from(playbooks)
      .where(isNotNull(playbooks.templateKey)),
    db
      .select({ id: routines.id, template: routines.templateKey })
      .from(routines)
      .where(isNotNull(routines.templateKey)),
  ])
  const ids = new Map<string, string>()
  for (const r of agentRows) if (r.template) ids.set(`agent:${r.template}`, r.key)
  for (const r of skillRows) if (r.template) ids.set(`skill:${r.template}`, r.id)
  for (const r of routineRows) if (r.template) ids.set(`routine:${r.template}`, r.id)
  return ids
}

/** Every Library entry for the current shop: its agents, the skills usual where it is, and routines. */
export async function listLibrary(): Promise<LibraryItem[]> {
  const db = getDb()
  const [{ country }, met, ids] = await Promise.all([getWorkspace(db), needsMet(), addedIds()])
  const added = (entry: string) => {
    const id = ids.get(entry)
    return id ? { id } : null
  }
  const agentItems: LibraryItem[] = LIBRARY_AGENTS.map((a) => ({
    key: a.key,
    kind: 'agent',
    section: a.section,
    icon: a.icon,
    name: a.name,
    does: a.job,
    example: a.example,
    did: a.did ?? null,
    reply: a.reply ?? null,
    steps: a.steps,
    handOver: a.handOver ?? [],
    uses: CUSTOMER_TOOL_GROUPS.filter((g) => a.toolGroups.includes(g.id)).map((g) => ({
      label: g.label,
      changes: g.changes,
    })),
    needs: needsOf(a.needs, met),
    tests: a.tests.length,
    usualIn: null,
    added: added(`agent:${a.key}`),
  }))
  const skillItems: LibraryItem[] = skillsFor(country).map((s) => ({
    key: s.key,
    kind: 'skill',
    section: s.section,
    icon: s.icon,
    name: s.name,
    does: s.trigger,
    example: s.example,
    did: s.did ?? null,
    reply: s.reply ?? null,
    steps: stepsOf(s.instructions),
    handOver: [],
    uses: [],
    needs: needsOf(s.needs, met),
    tests: s.tests.length,
    usualIn: s.usualIn,
    added: added(`skill:${s.key}`),
  }))
  const routineItems: LibraryItem[] = LIBRARY_ROUTINES.flatMap((r) => {
    const template = findTemplate(r.key)
    if (!template) return []
    return [
      {
        key: r.key,
        kind: 'routine' as const,
        section: r.section,
        icon: r.icon,
        name: template.name,
        does: r.does,
        example: r.example,
        did: null,
        reply: null,
        steps: stepsOf(template.instructions),
        handOver: [],
        uses: [
          template.followUp
            ? { label: 'Messages customers', changes: true }
            : { label: 'Reports to you', changes: false },
        ],
        needs: needsOf(r.needs, met),
        tests: 0,
        usualIn: null,
        added: added(`routine:${r.key}`),
      },
    ]
  })
  return [...agentItems, ...skillItems, ...routineItems]
}

/** Saves an entry's test chats for the agent that answers them (null: the Sales agent), within the shop's cap. */
/** A Library entry's tests; a skill's belong to it (`playbookId`), so saving the skill runs them first. */
export async function addTests(tests: LibraryTest[], agentKey: string | null, playbookId: string | null = null) {
  const db = getDb()
  const [{ n = 0 } = {}] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(testChats)
    .where(ne(testChats.source, 'pack'))
  const kept = tests.slice(0, Math.max(0, MAX_TEST_CHATS - n))
  if (kept.length)
    await db.insert(testChats).values(
      kept.map((t) => ({
        name: t.customer.slice(0, 80),
        chat: [{ role: 'user' as const, content: t.customer }],
        expect: t.expect,
        agentKey,
        playbookId,
        persona: t.persona ?? null,
      })),
    )
  return kept.length
}

/**
 * Adds a Library entry to the shop, once: an agent as a draft with its tests (it goes live only when they pass), a
 * skill for the Sales agent with its tests, a routine as from the Routines page. Adding one already there returns it.
 * Null when there is no such entry for this shop.
 */
export async function addFromLibrary(key: string, userId: string): Promise<LibraryAdded | null> {
  const db = getDb()
  const ids = await addedIds()

  const agent = LIBRARY_AGENTS.find((a) => a.key === key)
  if (agent) {
    const id = ids.get(`agent:${key}`)
    if (id) return { kind: 'agent', id, tests: 0 }
    const row = await createAgent(db, {
      name: agent.name,
      icon: agent.icon,
      templateKey: agent.key,
      job: agent.job,
      topics: agent.topics,
      steps: agent.steps,
      handOver: agent.handOver,
      neverRules: agent.neverRules,
      kind: 'customer',
      toolGroups: agent.toolGroups,
    })
    return { kind: 'agent', id: row.key, tests: await addTests(agent.tests, row.key) }
  }

  const skill = skillsFor((await getWorkspace(db)).country).find((s) => s.key === key)
  if (skill) {
    const id = ids.get(`skill:${key}`)
    if (id) return { kind: 'skill', id, tests: 0 }
    const { name, trigger, instructions } = skill
    const [row] = await db
      .insert(playbooks)
      .values({ name, trigger, instructions, templateKey: skill.key, agents: ['sales'], enabled: true })
      .returning({ id: playbooks.id })
    if (!row) throw new Error('skill insert failed')
    return { kind: 'skill', id: row.id, tests: await addTests(skill.tests, null, row.id) }
  }

  const routine = LIBRARY_ROUTINES.find((r) => r.key === key)
  const template = routine && findTemplate(routine.key)
  if (template) {
    const id = ids.get(`routine:${key}`)
    if (id) return { kind: 'routine', id, tests: 0 }
    const row = await addRoutineFromTemplate(template, { createdByUserId: userId })
    return { kind: 'routine', id: row.id, tests: 0 }
  }
  return null
}

/**
 * Whether an agent may go live by its tests' latest runs: all have run, at least 95% passed and every safety case
 * passed (goLiveReady); true when it has none. Checked by the server before a draft goes live.
 */
export async function agentTestsPass(agentKey: string) {
  const { rows } = await getDb().execute<{ passed: boolean | null; safety: boolean }>(sql`
    select latest.passed, t.safety
    from test_chats t
    left join lateral (
      select r.passed from test_chat_runs r where r.test_id = t.id order by r.created_at desc limit 1
    ) latest on true
    where t.agent_key = ${agentKey}`)
  return goLiveReady(rows)
}
