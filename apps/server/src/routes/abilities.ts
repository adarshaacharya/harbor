import { addFromLibrary, agentTestsPass, checkSkillEdit, listLibrary, runTestsFor, testsMeetGoLive } from '@harbor/ai'
import { type Db, eq, getAgents, playbooks, saveAgent, sql } from '@harbor/db'
import { type Ability, type AbilitySwitched, CUSTOMER_TOOL_GROUPS, switchAbilityBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const toolsOf = (groups: string[]) =>
  CUSTOMER_TOOL_GROUPS.filter((g) => groups.includes(g.id)).map((g) => ({ label: g.label, changes: g.changes }))
const stepsOf = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim())
    .filter(Boolean)

/**
 * What the shop assistant can do, as one list (Manifest's agent grid): the Library's agents and skills and the ones the
 * owner made, each with whether it's on, its chats this week, its right answers and tests. Switching one on adds it
 * from the Library when needed; an agent goes live only once its tests pass (they run first), as a Library agent does.
 */
export function abilityRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  async function abilities(): Promise<Ability[]> {
    const since = sql`now() - interval '7 days'`
    const checked = sql`now() - interval '30 days'`
    const bad = sql`(r.flagged and coalesce(r.verdict, '') <> 'wrong')`
    const [library, skills, agents, skillChats, agentChats, skillRight, agentRight, tests] = await Promise.all([
      listLibrary(),
      db.select().from(playbooks),
      getAgents(db),
      db.execute<{ id: string; n: number }>(sql`
        select playbook_id as id, count(distinct conversation_id)::int as n from playbook_runs
        where created_at > ${since} group by 1`),
      db.execute<{ key: string; n: number }>(sql`
        select agent_key as key, count(distinct conversation_id)::int as n from messages
        where sender_type = 'ai' and agent_key is not null and created_at > ${since} group by 1`),
      db.execute<{ id: string; checked: number; bad: number }>(sql`
        select pr.playbook_id as id, count(distinct r.id)::int as checked, (count(distinct r.id) filter (where ${bad}))::int as bad
        from chat_reviews r join playbook_runs pr on pr.conversation_id = r.conversation_id and pr.created_at <= r.covers_until
        where r.created_at > ${checked} and r.signals <> '{}'::jsonb group by 1`),
      db.execute<{ key: string; checked: number; bad: number }>(sql`
        select coalesce((select m.agent_key from messages m where m.conversation_id = r.conversation_id
            and m.sender_type = 'ai' and m.created_at <= r.covers_until order by m.created_at desc limit 1), 'sales') as key,
          count(*)::int as checked, (count(*) filter (where ${bad}))::int as bad
        from chat_reviews r where r.created_at > ${checked} and r.signals <> '{}'::jsonb group by 1`),
      db.execute<{ agent_key: string | null; playbook_id: string | null; passed: boolean | null }>(sql`
        select t.agent_key, t.playbook_id, latest.passed from test_chats t
        left join lateral (select passed from test_chat_runs r where r.test_id = t.id order by r.created_at desc limit 1)
          latest on true`),
    ])
    const chatsBySkill = new Map(skillChats.rows.map((r) => [r.id, r.n]))
    const chatsByAgent = new Map(agentChats.rows.map((r) => [r.key, r.n]))
    const right = (rows: { checked: number; bad: number }[]) => {
      const r = rows[0]
      return r?.checked ? { checked: r.checked, right: r.checked - r.bad } : null
    }
    const testsOf = (match: (t: (typeof tests.rows)[number]) => boolean) => {
      const own = tests.rows.filter(match)
      return { passed: own.filter((t) => t.passed).length, total: own.length }
    }
    const skillStats = (id: string) => ({
      chats: chatsBySkill.get(id) ?? 0,
      right: right(skillRight.rows.filter((r) => r.id === id)),
      tests: testsOf((t) => t.playbook_id === id),
    })
    const agentStats = (key: string) => ({
      chats: chatsByAgent.get(key) ?? 0,
      right: right(agentRight.rows.filter((r) => r.key === key)),
      tests: testsOf((t) => t.agent_key === key),
    })
    const skillOn = (s: (typeof skills)[number]) => s.enabled && (!s.endsAt || s.endsAt > new Date())
    const shown = new Set<string>()

    const fromLibrary = library.flatMap((item): Ability[] => {
      if (item.kind === 'routine') return []
      const ref = item.added?.id ?? null
      if (ref) shown.add(`${item.kind}:${ref}`)
      const skill = item.kind === 'skill' && ref ? skills.find((s) => s.id === ref) : undefined
      const agent = item.kind === 'agent' && ref ? agents.find((a) => a.key === ref) : undefined
      const stats = skill ? skillStats(skill.id) : agent ? agentStats(agent.key) : null
      return [
        {
          key: `library:${item.key}`,
          kind: item.kind,
          name: skill?.name ?? agent?.name ?? item.name,
          does: item.does,
          section: item.section,
          icon: item.icon,
          ref,
          on: skill ? skillOn(skill) : agent ? agent.status === 'live' : false,
          trying: agent && agent.status !== 'live' ? agent.testers.length : 0,
          needs: item.needs.filter((x) => !x.met).map(({ label, link }) => ({ label, link })),
          chats: stats?.chats ?? null,
          right: stats?.right ?? null,
          tests: stats?.tests ?? { passed: 0, total: item.tests },
          example: item.example,
          did: item.did,
          reply: item.reply,
          steps: agent ? agent.steps : skill ? stepsOf(skill.instructions) : item.steps,
          uses: agent ? toolsOf(agent.toolGroups) : item.uses,
        },
      ]
    })
    // The owner's own: skills for the customer-facing agents, and customer agents they made.
    const ownSkills = skills
      .filter(
        (s) =>
          !shown.has(`skill:${s.id}`) &&
          s.agents.some((a) => a === 'sales' || agents.some((x) => x.key === a && x.kind === 'customer')),
      )
      .map(
        (s): Ability => ({
          key: `skill:${s.id}`,
          kind: 'skill',
          name: s.name,
          does: s.trigger,
          section: 'own',
          icon: 'book',
          ref: s.id,
          on: skillOn(s),
          trying: 0,
          needs: [],
          ...skillStats(s.id),
          example: null,
          did: null,
          reply: null,
          steps: stepsOf(s.instructions),
          uses: [],
        }),
      )
    const ownAgents = agents
      .filter((a) => a.kind === 'customer' && !a.builtIn && !shown.has(`agent:${a.key}`))
      .map(
        (a): Ability => ({
          key: `agent:${a.key}`,
          kind: 'agent',
          name: a.name,
          does: a.job || a.topics,
          section: 'own',
          icon: a.icon,
          ref: a.key,
          on: a.status === 'live',
          trying: a.status === 'live' ? 0 : a.testers.length,
          needs: [],
          ...agentStats(a.key),
          example: null,
          did: null,
          reply: null,
          steps: a.steps,
          uses: toolsOf(a.toolGroups),
        }),
      )
    return [...fromLibrary, ...ownSkills, ...ownAgents]
  }

  app.get('/', can('read', 'Workspace'), async (c) => c.json(await abilities()))

  // On: added from the Library when needed; a skill turns on (one added from a file runs its tests first), an agent
  // runs its tests and goes live only if they pass. Off: a skill is turned off, an agent goes back to a draft.
  app.post('/:key', can('update', 'Workspace'), zValidator('json', switchAbilityBody), async (c) => {
    const { on } = c.req.valid('json')
    const ability = (await abilities()).find((a) => a.key === c.req.param('key'))
    if (!ability) return c.json({ error: 'Not found' }, 404)
    if (on && ability.needs.length) return c.json({ error: `First: ${ability.needs[0]?.label}` }, 409)
    let ref = ability.ref
    if (!ref) {
      if (!on) return c.json({ on: false, ref: null } satisfies AbilitySwitched)
      const added = await addFromLibrary(ability.key.replace(/^library:/, ''), c.get('user').id)
      if (!added) return c.json({ error: 'Not found' }, 404)
      ref = added.id
    }
    if (ability.kind === 'skill') {
      const [skill] = await db.select().from(playbooks).where(eq(playbooks.id, ref))
      if (!skill) return c.json({ error: 'Not found' }, 404)
      if (on && skill.needsTests) {
        const run = await checkSkillEdit(skill)
        if (!(await testsMeetGoLive(run)))
          return c.json({
            on: false,
            ref,
            error: `Only ${run.passed} of ${run.total} tests pass. Open it to fix them.`,
          } satisfies AbilitySwitched)
      }
      await db
        .update(playbooks)
        .set({ enabled: on, ...(on && { needsTests: false }) })
        .where(eq(playbooks.id, ref))
      return c.json({ on, ref } satisfies AbilitySwitched)
    }
    if (on) {
      // Its tests run now unless their latest runs already pass.
      if (!(await agentTestsPass(ref))) {
        const run = await runTestsFor({ agentKey: ref })
        if (!(await agentTestsPass(ref)))
          return c.json({
            on: false,
            ref,
            error: `Only ${run.passed} of ${run.total} tests pass. Open it to fix them.`,
          } satisfies AbilitySwitched)
      }
    }
    await saveAgent(db, ref, { status: on ? 'live' : 'draft' })
    return c.json({ on, ref } satisfies AbilitySwitched)
  })

  return app
}
