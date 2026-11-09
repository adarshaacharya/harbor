/**
 * No doubles, without the AI: a retried reply that asks the team the same thing again reuses the request already
 * waiting, so the team is asked (and notified) once; a different request still gets its own.
 *
 *   pnpm --filter @omni/ai eval no-doubles
 */
import { and, approvals, contacts, conversations, eq, getDb, inboxes, inShop, requestApproval, sql } from '@omni/db'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
if (!shops[0]) throw new Error('No shop in the dev database')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

console.log('# No doubles eval\n')
await inShop(shops[0].id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  const [contact] = await db.insert(contacts).values({ name: 'Eval Doubles' }).returning({ id: contacts.id })
  const [c] = await db
    .insert(conversations)
    .values({ inboxId: inbox!.id, contactId: contact!.id })
    .returning({ id: conversations.id })
  try {
    const ask = (orderNumber: number) =>
      requestApproval(db, {
        kind: 'refund',
        conversationId: c!.id,
        summary: `Refund order #${orderNumber}`,
        payload: { orderNumber, amount: 2400 },
      })
    const first = await ask(1001)
    const again = await ask(1001)
    const count = async () =>
      (
        await db
          .select({ id: approvals.id })
          .from(approvals)
          .where(and(eq(approvals.conversationId, c!.id), eq(approvals.status, 'pending')))
      ).length
    check(
      'the same request twice makes one',
      first?.id === again?.id && (await count()) === 1,
      `${await count()} waiting`,
    )
    await ask(1002)
    check('a different request still gets its own', (await count()) === 2, `${await count()} waiting`)
  } finally {
    await db.delete(conversations).where(eq(conversations.id, c!.id))
    await db.delete(contacts).where(eq(contacts.id, contact!.id))
  }
})
recordEval('no-doubles', 'no doubles', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
