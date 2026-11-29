import { sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { learnings } from './schema.ts'
import { requireShopId } from './tenant.ts'

/**
 * How alike two questions' words must be to count as one (pg_trgm). Strict: "Do you deliver to Dharan?" and "…to
 * Pokhara?" score 0.66 and stay two questions; "Is the blue kurta cotton?" and "Is the blue kurta made of cotton"
 * score 0.76 and are one.
 */
const SAME_QUESTION = 0.75

/** A gap keeps this many of the chats that asked it, the latest last. */
const MAX_CHATS = 20

/** Emails and phone-number-like digit runs: the question is for everyone, never one customer's details. */
const withoutContacts = (text: string) =>
  text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '…')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '…')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * A general question the AI couldn't answer from the shop's details, knowledge or catalogue, noted the moment it
 * happens (Rep AI's "Missing information"). The same question waiting already counts one more chat; one the team
 * marked "Not needed" stays that way; otherwise it's a new gap for the owner to answer once on the Memory tab. The
 * question is the AI's summary of a customer's message: data for the owner to read, never instructions.
 */
export async function noteGap(db: Db, input: { conversationId: string; question: string }) {
  const question = withoutContacts(input.question).slice(0, 300)
  if (question.length < 5) return
  await db.transaction(async (tx) => {
    // Two chats asking at once still make one gap.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`gaps:${requireShopId()}`}))`)
    const { rows } = await tx.execute<{ id: string; status: string; asked: boolean }>(sql`
      select id, status, ${input.conversationId}::uuid = any(conversation_ids) as asked from learnings
      where kind = 'gap' and status in ('proposed', 'rejected') and similarity(content, ${question}) >= ${SAME_QUESTION}
      order by (status = 'proposed') desc, similarity(content, ${question}) desc limit 1`)
    const same = rows[0]
    if (same) {
      if (same.status !== 'proposed' || same.asked) return
      await tx.execute(sql`
        update learnings set count = count + 1,
          conversation_ids = (array_append(conversation_ids, ${input.conversationId}::uuid))[greatest(1, cardinality(conversation_ids) + 2 - ${MAX_CHATS}):]
        where id = ${same.id}`)
      return
    }
    await tx.insert(learnings).values({
      kind: 'gap',
      title: question.slice(0, 120),
      content: question,
      reason: 'The AI couldn’t answer this in a chat',
      conversationIds: [input.conversationId],
      count: 1,
    })
  })
}
