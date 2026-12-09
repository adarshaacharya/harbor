import { type EmailAccount, fetchNewEmails } from '@harbor/channels'
import { and, type Db, decryptSecret, eq, inboxes, webhookEvents } from '@harbor/db'
import { log } from '@harbor/log'
import { type Attachment, type EmailInboxConfig, type InboundWebhookJob, QUEUES } from '@harbor/shared'
import { saveUpload } from '@harbor/storage'
import type { PgBoss } from 'pg-boss'

const POLL_MS = 60_000

const accountOf = (config: EmailInboxConfig): EmailAccount => ({
  address: config.address,
  username: config.username,
  password: decryptSecret(config.passwordEncrypted),
  fromName: config.fromName,
  imap: config.imap,
  smtp: config.smtp,
})

/** The mailbox's login, for sending. Undefined once it is disconnected. */
export async function loadEmailAccount(db: Db, accountId: string) {
  const [inbox] = await db
    .select({ config: inboxes.config })
    .from(inboxes)
    .where(and(eq(inboxes.channel, 'email'), eq(inboxes.externalAccountId, accountId)))
  const config = inbox?.config as EmailInboxConfig | undefined
  return config?.passwordEncrypted ? accountOf(config) : undefined
}

/**
 * Fetches new mail from every connected mailbox and hands each email to the same pipeline webhooks use.
 * Attachments are stored first, so the pipeline only sees /uploads paths.
 */
async function pollOnce(db: Db, boss: PgBoss) {
  const mailboxes = await db.select().from(inboxes).where(eq(inboxes.channel, 'email'))
  for (const inbox of mailboxes) {
    const config = inbox.config as EmailInboxConfig
    if (!config.passwordEncrypted) continue
    const save = (patch: Partial<EmailInboxConfig>) =>
      db
        .update(inboxes)
        .set({ config: { ...config, ...patch, lastCheckedAt: new Date().toISOString() } })
        .where(eq(inboxes.id, inbox.id))
    try {
      const { state, emails, skipped } = await fetchNewEmails(accountOf(config), config.state ?? null)
      for (const email of emails) {
        const files: Attachment[] = []
        for (const a of email.attachments) {
          const url = await saveUpload(a.bytes, a.mimeType)
          files.push({
            type: a.mimeType.startsWith('image/') ? 'image' : 'document',
            url,
            mimeType: a.mimeType,
            name: a.name,
          })
        }
        const [event] = await db
          .insert(webhookEvents)
          .values({ source: 'email', payload: { ...email.message, files } })
          .returning({ id: webhookEvents.id })
        if (event) await boss.send(QUEUES.inboundWebhook, { eventId: event.id } satisfies InboundWebhookJob)
      }
      if (emails.length || skipped) log.info(`[email] ${config.address}: ${emails.length} new, ${skipped} skipped`)
      await save({ state, lastError: null })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`[email] ${config.address}: ${message}`)
      await save({ lastError: message })
    }
  }
}

/** Checks mailboxes every minute. Runs never overlap, so a slow server cannot pile up connections. */
export function startEmailPolling(db: Db, boss: PgBoss) {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      await pollOnce(db, boss)
    } catch (err) {
      log.error('[email] poll failed', err)
    } finally {
      running = false
    }
  }
  void tick()
  const timer = setInterval(tick, POLL_MS)
  return () => clearInterval(timer)
}
