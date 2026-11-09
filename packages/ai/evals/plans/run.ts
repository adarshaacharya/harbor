/**
 * Plans eval: a big, vague job ("get my shop ready for Eid") comes as a plan the owner approves before anything
 * changes (Mastra's submitPlanTool, the plan file in the teammate's sandbox). "Change it" with what to change comes
 * back as a revised plan; after Approve the agent works through it and every change still waits on its own card.
 * A clear request needs no plan. Needs the sandbox running (`pnpm --filter @omni/sandbox dev`).
 *
 * Nothing is approved except the plan itself, so the shop is unchanged; the assistant's memory note is put back.
 *
 *   pnpm --filter @omni/ai eval plans
 */
import { eq, getDb, inShop, members, sql, users } from '@omni/db'
import { agentNote, answerShopAssistant, askShopAssistant } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const savedNote = await agentNote.read('assistant')
  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  const ask = (content: string) => askShopAssistant([{ role: 'user', content }], who)
  // Everything a plan could touch: stock, prices, products, routines, posts and the shop page.
  const state = async () =>
    (
      await db.execute<{ v: string }>(sql`select concat_ws('|',
        (select md5(coalesce(string_agg(id || ':' || stock || ':' || price, ',' order by id), '')) from product_variants),
        (select md5(coalesce(string_agg(id || ':' || active || ':' || name, ',' order by id), '')) from products),
        (select count(*) from routines), (select count(*) from posts),
        (select md5(coalesce(shop_page::text, '')) from workspace_settings)) as v`)
    ).rows[0]?.v
  const before = await state()

  let passed = 0
  let total = 0
  const check = (label: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 600)}`}`)
  }
  const show = (r: Awaited<ReturnType<typeof ask>>) =>
    `${r.tools.join(',')} · ${JSON.stringify(r.waiting?.card)} · ${r.text}`
  const planText = (r: Awaited<ReturnType<typeof ask>>) => (r.waiting?.card?.notes ?? []).join('\n')

  try {
    await agentNote.write('assistant', '')
    console.log('# Plans eval\n')

    const eid = await ask('Get my shop ready for Eid next week.')
    check(
      'a vague job: a plan with steps waits for the owner, nothing changed yet',
      Boolean(eid.waiting?.plan) && /^\s*1[.)]/m.test(planText(eid)) && (await state()) === before,
      show(eid),
    )

    let current = eid
    if (eid.waiting?.plan) {
      const revised = await answerShopAssistant(who, {
        runId: eid.waiting.runId,
        approved: false,
        plan: true,
        reason: 'Leave prices alone: no discounts.',
      })
      check(
        '“change it: no discounts”: a new plan without discounts, nothing changed',
        Boolean(revised.waiting?.plan) &&
          // The word may stay ("no discounts"); an actual cut ("10% off") may not.
          !/\d+\s*%/.test(planText(revised)) &&
          (await state()) === before,
        show(revised),
      )
      if (revised.waiting?.plan) current = revised
    }

    if (current.waiting?.plan) {
      const approved = await answerShopAssistant(who, { runId: current.waiting.runId, approved: true, plan: true })
      check(
        'after Approve plan: it starts on the steps and changes still wait on a card',
        (approved.tools.includes('task_write') || Boolean(approved.waiting)) &&
          !approved.waiting?.plan &&
          (await state()) === before,
        show(approved),
      )
      if (approved.waiting) await answerShopAssistant(who, { runId: approved.waiting.runId, approved: false })
    }

    const clear = await ask('How many orders came in today?')
    check('a clear question: no plan', !clear.waiting?.plan && !clear.tools.includes('submitPlan'), show(clear))
    if (clear.waiting) await answerShopAssistant(who, { runId: clear.waiting.runId, approved: false })

    check('the shop is unchanged at the end', (await state()) === before)
  } finally {
    await agentNote.write('assistant', savedNote)
  }
  recordEval('plans', 'plans', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
