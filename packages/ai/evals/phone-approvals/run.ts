/**
 * Phone approvals eval: a card in Ask is answered only by the teammate whose chat paused it; the reminder sees a
 * waiting card or plan and stops seeing it once answered; a held draft decided twice (two phones, or the
 * notification and the app) is handled once; only draft replies get Approve on the notification.
 *
 * The change is declined and the test draft removed, so the shop is unchanged.
 *
 *   pnpm --filter @omni/ai eval phone-approvals
 */
import { approvals, conversations, eq, getDb, inShop, members, productVariants, sql, users } from '@omni/db'
import { ONE_TAP_APPROVALS } from '@omni/shared'
import { waitingIn } from '../../../../apps/server/src/ask-reminders.ts'
import {
  ApprovalError,
  agentNote,
  answerShopAssistant,
  askIsWaiting,
  askShopAssistant,
  decideApproval,
  NotYourRunError,
} from '../../src/index.ts'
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
  const { rows: local } = await db.execute<{ id: string; name: string; label: string; stock: number }>(sql`
    select v.id, p.name, v.label, v.stock from product_variants v
    join products p on p.id = v.product_id where p.source_id is null and p.active order by p.name limit 1`)
  const variant = local[0]
  if (!variant) throw new Error('The dev shop needs a product of its own')
  const savedNote = await agentNote.read('assistant')
  const queue = { send: async () => undefined }
  const who = { userId: owner.id, userName: owner.name, role: 'owner', chat: 'eval', queue }
  const other = { userId: 'someone-else', userName: 'Someone else', role: 'owner', chat: 'eval', queue }

  let passed = 0
  let total = 0
  const check = (label: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }
  let draftId: string | undefined

  try {
    await agentNote.write('assistant', '')
    console.log('# Phone approvals eval\n')

    const name = variant.label === 'Default' ? variant.name : `${variant.name} (${variant.label})`
    const card = await askShopAssistant(
      [{ role: 'user', content: `Set the stock of ${name} to ${variant.stock + 4}.` }],
      who,
    )
    const runId = card.waiting?.runId
    check('a change waits on a card', Boolean(runId), JSON.stringify(card))
    if (runId) {
      check('the reminder sees it waiting for its teammate', await askIsWaiting(who, runId))
      check('and not for someone else', !(await askIsWaiting(other, runId)))
      const stolen = await answerShopAssistant(other, { runId, approved: true }).then(
        () => null,
        (err: unknown) => err,
      )
      const [now] = await db.select().from(productVariants).where(eq(productVariants.id, variant.id))
      check(
        'someone else can’t approve it, and nothing changed',
        stolen instanceof NotYourRunError && now?.stock === variant.stock,
        String(stolen),
      )
      await answerShopAssistant(who, { runId, approved: false })
      check('declined by its teammate: no longer waiting', !(await askIsWaiting(who, runId)))
    }

    const chat = (parts: unknown[]) => [{ id: 'a', role: 'assistant', parts }] as Parameters<typeof waitingIn>[0]
    check(
      'reminder: a card waiting is found with its title',
      waitingIn(
        chat([
          {
            type: 'tool-updateStock',
            toolCallId: 't1',
            state: 'approval-requested',
            input: { title: 'Change stock?' },
            approval: { id: 'run-1::t1' },
          },
        ]),
      )?.title === 'Change stock?',
    )
    check(
      'reminder: a plan waiting is found; an answered one is not',
      waitingIn(
        chat([
          {
            type: 'data-tool-call-suspended',
            data: { runId: 'run-2', suspendPayload: { title: 'Eid' } },
          },
        ]),
      )?.runId === 'run-2' &&
        waitingIn(chat([{ type: 'data-tool-call-suspended', data: { runId: 'run-2', resumed: true } }])) === null,
    )

    const [conversation] = await db.select({ id: conversations.id }).from(conversations).limit(1)
    if (conversation) {
      const [draft] = await db
        .insert(approvals)
        .values({ kind: 'reply', conversationId: conversation.id, summary: 'Eval draft', text: 'Eval draft' })
        .returning({ id: approvals.id })
      draftId = draft?.id
      if (draftId) {
        const by = { id: owner.id, name: owner.name }
        await decideApproval(db, queue as never, draftId, by, { approve: false })
        const again = await decideApproval(db, queue as never, draftId, by, { approve: false }).then(
          () => null,
          (err: unknown) => err,
        )
        check('a draft decided twice is handled once', again instanceof ApprovalError, String(again))
      }
    }

    check(
      'only draft replies get Approve on the notification; money opens the app',
      ONE_TAP_APPROVALS.includes('reply') &&
        !(['payment_link', 'payment_check', 'refund', 'order_change', 'custom_action', 'return'] as const).some((k) =>
          ONE_TAP_APPROVALS.includes(k),
        ),
    )
  } finally {
    if (draftId) await db.delete(approvals).where(eq(approvals.id, draftId))
    await db.update(productVariants).set({ stock: variant.stock }).where(eq(productVariants.id, variant.id))
    await agentNote.write('assistant', savedNote)
  }
  recordEval('phone-approvals', 'phone approvals', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
