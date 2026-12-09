import { and, contacts, conversations, type Db, eq, sql, workspaceSettings } from '@harbor/db'
import { emailConfigured } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'

/** The page stopped checking for replies this long ago: the visitor has left. */
const LEFT_MS = 2 * 60 * 1000
/** One email for a burst of replies. */
const EMAIL_GAP = "interval '30 minutes'"

/**
 * A website chat reply sent after the visitor left the page goes to the email they gave, with a link back to the
 * page they chatted on. Claimed in one update, so two replies at once send one email. A failure only logs: the
 * reply is still in the chat.
 */
export async function emailAwayVisitor(db: Db, conversationId: string, text: string) {
  if (!emailConfigured || !text.trim()) return
  const [chat] = await db
    .update(conversations)
    .set({ visitorEmailedAt: new Date() })
    .where(
      and(
        eq(conversations.id, conversationId),
        sql`${conversations.visitorSeenAt} < now() - make_interval(secs => ${LEFT_MS / 1000})`,
        sql`(${conversations.visitorEmailedAt} is null or ${conversations.visitorEmailedAt} < now() - ${sql.raw(EMAIL_GAP)})`,
        sql`exists (select 1 from ${contacts} c where c.id = ${conversations.contactId} and c.email is not null and c.blocked_at is null)`,
      ),
    )
    .returning({ contactId: conversations.contactId, page: conversations.visitorPage })
  if (!chat) return
  const [contact] = await db.select({ email: contacts.email }).from(contacts).where(eq(contacts.id, chat.contactId))
  const [shop] = await db.select({ name: workspaceSettings.name }).from(workspaceSettings)
  if (!contact?.email) return
  const from = shop?.name ?? 'The shop'
  try {
    await sendMail({
      to: contact.email,
      subject: `${from} replied to your message`,
      from,
      lines: [text.slice(0, 2000)],
      ...(chat.page ? { action: { label: 'Reply in the chat', url: chat.page } } : {}),
    })
  } catch (err) {
    log.warn('[widget] reply email failed', err instanceof Error ? err.message : err)
  }
}
