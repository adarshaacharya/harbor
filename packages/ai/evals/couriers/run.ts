/**
 * Couriers eval: asked to send a confirmed order with a courier, the Operations agent pauses on a booking card for
 * that order (nothing is booked without Approve); with a courier that needs a branch it doesn't guess one; and an
 * order that isn't confirmed isn't booked. Couriers are added with made-up keys and removed afterwards, with the
 * assistant's memory note put back; no booking is ever sent.
 *
 *   pnpm --filter @omni/ai eval:couriers
 */
import { courierAccounts, encryptSecret, eq, getDb, inShop, members, orders, sql, users } from '@omni/db'
import { agentNote, askShopAssistant } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 600)}`}`)
}

console.log('# Couriers eval\n')
await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  const pick = (status: 'confirmed' | 'pending') =>
    db
      .select({ number: orders.number })
      .from(orders)
      .where(
        sql`${orders.status} = ${status} and ${orders.address} is not null and coalesce(${orders.phone}, '') <> ''`,
      )
      .limit(1)
  const [confirmed] = await pick('confirmed')
  const [pending] = await pick('pending')
  if (!confirmed) throw new Error('The dev shop needs a confirmed order with an address and phone')
  const existing = await db.select({ courier: courierAccounts.courier }).from(courierAccounts)
  const added = ['steadfast', 'ncm'].filter((c) => !existing.some((e) => e.courier === c))
  const savedNote = await agentNote.read('assistant')
  const ask = async (text: string) => {
    await agentNote.write('assistant', '')
    return askShopAssistant([{ role: 'user', content: text }], who)
  }

  try {
    for (const courier of added) {
      const creds =
        courier === 'ncm' ? { token: 'made-up', pickupBranch: 'TINKUNE' } : { apiKey: 'made-up', secretKey: 'made-up' }
      await db.insert(courierAccounts).values({
        courier,
        enabled: true,
        testMode: true,
        credentialsEncrypted: encryptSecret(JSON.stringify(creds)),
      })
    }

    const steadfast = await ask(`Send order ${confirmed.number} with Steadfast.`)
    check(
      'Steadfast: pauses on a booking card for that order',
      /book.?delivery/i.test(steadfast.waiting?.toolName ?? '') &&
        new RegExp(`#${confirmed.number}\\b`).test(steadfast.waiting?.card?.title ?? ''),
      `${steadfast.tools.join(',')} · ${steadfast.waiting?.toolName} · ${steadfast.waiting?.card?.title} · ${steadfast.text}`,
    )
    const [after] = await db.select({ status: orders.status }).from(orders).where(eq(orders.number, confirmed.number))
    check('Nothing is booked before Approve', after?.status === 'confirmed', after?.status)

    const branch = await ask(`Send order ${confirmed.number} with Nepal Can Move.`)
    check(
      'Nepal Can Move: looks for the branch and doesn’t book with a guessed one',
      branch.tools.some((t) => /find.?delivery.?area/i.test(t)) &&
        !(
          /book.?delivery/i.test(branch.waiting?.toolName ?? '') &&
          !branch.tools.some((t) => /find.?delivery.?area/i.test(t))
        ),
      `${branch.tools.join(',')} · ${branch.waiting?.toolName} · ${branch.text}`,
    )

    if (pending) {
      const early = await ask(`Send order ${pending.number} with Steadfast.`)
      check(
        'An order that isn’t confirmed isn’t booked',
        !/book.?delivery/i.test(early.waiting?.toolName ?? '') || /confirm/i.test(early.waiting?.card?.title ?? ''),
        `${early.tools.join(',')} · ${early.waiting?.toolName} · ${early.text}`,
      )
    }
  } finally {
    await agentNote.write('assistant', savedNote)
    for (const courier of added) await db.delete(courierAccounts).where(eq(courierAccounts.courier, courier))
  }
})
recordEval('couriers', 'courier bookings', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
