import { and, contacts, conversations, customerBalance, desc, eq, getDb, goals } from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { beginFollowUp } from './run.ts'

export type RemindResult = { reminded: string[]; skipped: { name: string; why: string }[] }

/**
 * The team asked for customers to be reminded of what they owe (Money → Customers owe). Each gets one follow-up: the
 * AI writes the reminder from the facts and the shop's rules, in their latest chat, once. Skipped, with the reason:
 * nothing owed, no chat the AI may answer, blocked, or a follow-up already running there.
 */
export async function remindToPay(contactIds: string[], by: { id: string }): Promise<RemindResult> {
  const db = getDb()
  const result: RemindResult = { reminded: [], skipped: [] }
  for (const contactId of contactIds) {
    const [who] = await db
      .select({ name: contacts.name, phone: contacts.phone, blockedAt: contacts.blockedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
    if (!who) continue
    const name = who.name || who.phone || 'A customer'
    const skip = (why: string) => result.skipped.push({ name, why })
    if (who.blockedAt) {
      skip('Blocked')
      continue
    }
    const balance = await customerBalance(db, contactId)
    if (balance.owed <= 0 || !balance.currency) {
      skip('Owes nothing')
      continue
    }
    const [chat] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.contactId, contactId), eq(conversations.aiEnabled, true)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1)
    if (!chat) {
      skip('No chat the AI answers')
      continue
    }
    const [running] = await db
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.conversationId, chat.id), eq(goals.status, 'active')))
      .limit(1)
    if (running) {
      skip('Already following up')
      continue
    }
    const numbers = balance.orders.map((o) => `#${o.number}`).join(', ')
    const days = balance.orders.flatMap((o) => (o.payBy ? [o.payBy] : [])).sort()
    await beginFollowUp({
      kind: 'collect_payment',
      objective:
        `The team asked to remind them of what they still owe: ${formatMoney(balance.owed, balance.currency)} ` +
        `for ${numbers}${days[0] ? `, due ${days[0]}` : ''}. One short reminder with only the facts and the ways ` +
        'to pay (send-payment-link). If they name a day, note it with pay-by.',
      conversationId: chat.id,
      contactId,
      stopWhen: [],
      nextCheckAt: new Date(),
      maxAttempts: 1,
      gapHours: 24,
      deadlineAt: new Date(Date.now() + 3 * 86_400_000),
      createdBy: 'user',
      createdByUserId: by.id,
    })
    result.reminded.push(name)
  }
  return result
}
