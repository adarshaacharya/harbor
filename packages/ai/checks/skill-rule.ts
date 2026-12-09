import { writeFileSync } from 'node:fs'
import { contacts, conversations, eq, getDb, inArray, inboxes, inShop, messages, playbooks, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { draftSkillRule, type RuleAnswer } from '../src/skill-rule.ts'

/**
 * "Keep this as a rule?" drafting, in the dev shop on a made-up chat and skills (removed afterwards), with the model
 * call answered here, so no AI runs. The call sees the customer's message the reply answered (not a later one) and
 * only the sales agent's skills that are on; a rule lands in the skill it names, an unknown skill makes a new one,
 * a fact or an empty rule offers nothing, a long rule is cut to one line, and a failing call offers nothing.
 * Writes skill-rule.report.json.
 *
 *   pnpm --filter @harbor/ai check:skill-rule
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')
const run = Date.now().toString().slice(-6)

const answer = (a: Partial<RuleAnswer>): RuleAnswer => ({
  reason: '',
  kind: 'rule',
  rule: 'Never offer cash on delivery outside the valley',
  skill: 'new',
  name: 'Delivery',
  when: 'The customer asks about delivery.',
  ...a,
})

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [contact] = await db
    .insert(contacts)
    .values({ name: `Rule check ${run}` })
    .returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('No chat')
  const skills = await db
    .insert(playbooks)
    .values([
      { name: `Rule check sales ${run}`, trigger: 'Delivery questions', instructions: 'Say delivery takes 2 days.' },
      { name: `Rule check off ${run}`, trigger: 'Never', instructions: 'Off.', enabled: false },
      { name: `Rule check assistant ${run}`, trigger: 'Couriers', instructions: 'Pick one.', agents: ['assistant'] },
    ])
    .returning({ id: playbooks.id, name: playbooks.name })
  const [sales, off, assistant] = skills as [(typeof skills)[0], (typeof skills)[0], (typeof skills)[0]]
  try {
    const t = (min: number) => new Date(Date.now() - (10 - min) * 60_000)
    const inserted = await db
      .insert(messages)
      .values([
        {
          conversationId: chat.id,
          direction: 'inbound',
          senderType: 'contact',
          status: 'received',
          content: `COD to Pokhara ${run}?`,
          createdAt: t(1),
        },
        {
          conversationId: chat.id,
          direction: 'outbound',
          senderType: 'ai',
          status: 'sent',
          content: 'Yes, cash on delivery works.',
          createdAt: t(2),
        },
        {
          conversationId: chat.id,
          direction: 'inbound',
          senderType: 'contact',
          status: 'received',
          content: 'A later message',
          createdAt: t(3),
        },
      ])
      .returning({ senderType: messages.senderType, createdAt: messages.createdAt })
    const reply = inserted.find((m) => m.senderType === 'ai')
    if (!reply) throw new Error('No reply')
    const input = {
      conversationId: chat.id,
      at: reply.createdAt,
      aiReply: 'Yes, cash on delivery works.',
      correction: 'Sorry, cash on delivery is only inside the valley. You can pay by eSewa.',
    }

    let seen: Parameters<NonNullable<Parameters<typeof draftSkillRule>[2]>>[0] | undefined
    const keyOf = (id: string) => `s${(seen?.skills.findIndex((s) => s.id === id) ?? -1) + 1}`
    let draft = await draftSkillRule(db, input, async (i) => {
      seen = i
      return answer({ skill: keyOf(sales.id) })
    })
    check(
      'the call sees the customer’s message the reply answered, not a later one',
      seen?.customer === `COD to Pokhara ${run}?`,
      seen?.customer,
    )
    const names = new Set(seen?.skills.map((s) => s.name))
    check(
      'only the sales agent’s skills that are on are offered',
      names.has(sales.name) && !names.has(off.name) && !names.has(assistant.name),
      [...names].join(', '),
    )
    check(
      'a rule lands in the skill it names',
      draft?.playbookId === sales.id && draft.rule === 'Never offer cash on delivery outside the valley',
      JSON.stringify(draft),
    )

    draft = await draftSkillRule(db, input, async () => answer({ skill: 's999' }))
    check(
      'an unknown skill makes a new one, with its name and when',
      draft?.playbookId === null && draft.name === 'Delivery' && draft.trigger === 'The customer asks about delivery.',
      JSON.stringify(draft),
    )
    draft = await draftSkillRule(db, input, async () => answer({ skill: keyOf(off.id) }))
    check('a skill that is off is never picked', draft?.playbookId === null, JSON.stringify(draft))

    draft = await draftSkillRule(db, input, async () => answer({ kind: 'fact', rule: '' }))
    check('a fact offers nothing', draft === null, JSON.stringify(draft))
    draft = await draftSkillRule(db, input, async () => answer({ rule: '  ' }))
    check('an empty rule offers nothing', draft === null, JSON.stringify(draft))

    draft = await draftSkillRule(db, input, async () => answer({ rule: `Always ask first.\n${'x'.repeat(400)}` }))
    check(
      'a long rule is cut to one line of 300 characters',
      draft?.rule.length === 300 && !draft.rule.includes('\n'),
      `${draft?.rule.length}`,
    )

    draft = await draftSkillRule(db, input, async () => {
      throw new Error('provider down')
    })
    check('a failing call offers nothing', draft === null, JSON.stringify(draft))
  } finally {
    await db.delete(messages).where(eq(messages.conversationId, chat.id))
    await db.delete(conversations).where(eq(conversations.id, chat.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
    await db.delete(playbooks).where(
      inArray(
        playbooks.id,
        skills.map((s) => s.id),
      ),
    )
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./skill-rule.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
