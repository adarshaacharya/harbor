import { randomUUID } from 'node:crypto'
import type { MailServer } from '@omni/shared'
import { ImapFlow } from 'imapflow'
import { type ParsedMail, simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
import { type ChannelAdapter, ChannelError, type InboundMessage, type OutboundEmail } from './types.ts'

export type EmailAccount = {
  address: string
  username: string
  password: string
  fromName?: string
  imap: MailServer
  smtp: MailServer
}

/** Where polling got to, so each run only fetches new mail. A new UIDVALIDITY means the mailbox was rebuilt. */
export type MailboxState = { uidValidity: string; lastUid: number }

export type FetchedEmail = {
  uid: number
  /** Ready for the inbound pipeline, minus stored files. */
  message: Omit<InboundMessage, 'files'>
  attachments: { bytes: Uint8Array; mimeType: string; name?: string }[]
}

const TIMEOUT_MS = 20_000
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const MAX_TEXT_CHARS = 10_000
const BATCH = 50

const imapClient = (account: EmailAccount) =>
  new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure,
    auth: { user: account.username, pass: account.password },
    logger: false,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: 60_000,
  })

const smtpTransport = (account: EmailAccount) =>
  nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth: { user: account.username, pass: account.password },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
  })

/** Short, readable reasons for the usual setup mistakes. */
function friendly(err: unknown, server: 'IMAP' | 'SMTP') {
  const e = err as { message?: string; code?: string; authenticationFailed?: boolean; responseCode?: number }
  const message = e.message ?? String(err)
  if (e.authenticationFailed || e.code === 'EAUTH' || /auth|credentials|login|password/i.test(message)) {
    return 'The email or password was not accepted. Most providers need an app password, not your normal one.'
  }
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return `The ${server} server name could not be found`
  if (e.code === 'ECONNREFUSED' || e.code === 'ETIMEDOUT' || /timeout/i.test(message)) {
    return `Could not reach the ${server} server. Check the server name and port.`
  }
  if (/certificate|self.signed|SSL|TLS/i.test(message)) return `The ${server} server's security settings did not match`
  return `${server}: ${message.split('\n')[0]?.slice(0, 160)}`
}

/** Logs in to both servers, the way connecting a mailbox in Settings checks it. */
export async function verifyEmailAccount(account: EmailAccount): Promise<string | null> {
  const imap = imapClient(account)
  try {
    await imap.connect()
    await imap.logout()
  } catch (err) {
    imap.close()
    return friendly(err, 'IMAP')
  }
  try {
    await smtpTransport(account).verify()
  } catch (err) {
    return friendly(err, 'SMTP')
  }
  return null
}

/** Auto-replies, newsletters, bounces and our own mail: storing them clutters the inbox and answering loops. */
export function automatedReason(mail: ParsedMail, ownAddress: string) {
  const header = (name: string) => {
    const value = mail.headers.get(name)
    return typeof value === 'string' ? value.toLowerCase() : value ? JSON.stringify(value).toLowerCase() : ''
  }
  const from = mail.from?.value[0]?.address?.toLowerCase() ?? ''
  if (!from) return 'no sender'
  if (from === ownAddress.toLowerCase()) return 'sent by this mailbox'
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce)/.test(from)) return 'system sender'
  const autoSubmitted = header('auto-submitted')
  if (autoSubmitted && autoSubmitted !== 'no') return 'auto-submitted'
  if (/bulk|junk|list|auto_reply/.test(header('precedence'))) return 'bulk mail'
  // mailparser gathers List-Id, List-Unsubscribe and the rest under one "list" header.
  if (header('list') || header('list-id') || header('list-unsubscribe')) return 'mailing list'
  if (header('x-autoreply') || header('x-autorespond') || header('x-auto-response-suppress').includes('all')) {
    return 'auto-reply'
  }
  return null
}

const QUOTE_STARTS = [
  /^On .{4,200}wrote:\s*$/m,
  /^-{2,}\s*Original Message\s*-{2,}/im,
  /^_{5,}\s*$/m,
  /^From: .+$/m,
  /^Sent from my (iPhone|iPad|Android|mobile)/im,
  /^Get Outlook for /im,
]

/** The customer's new words only: earlier quoted messages and the signature are cut off. */
export function cleanEmailText(text: string) {
  let body = text.replace(/\r\n?/g, '\n')
  for (const pattern of QUOTE_STARTS) {
    const match = body.match(pattern)
    if (match?.index !== undefined && match.index > 0) body = body.slice(0, match.index)
  }
  // "-- " on its own line starts a signature by convention.
  body = body.split(/\n-- ?\n/)[0] ?? body
  body = body
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n')
  return body
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS)
}

const references = (value: ParsedMail['references']) => (Array.isArray(value) ? value : value ? [value] : [])

function toMessage(mail: ParsedMail, account: EmailAccount, uid: number): FetchedEmail['message'] {
  const sender = mail.from?.value[0]
  const subject = mail.subject?.trim() || '(no subject)'
  const messageId = mail.messageId ?? `<${account.address}-${uid}@omni.local>`
  const text = cleanEmailText(mail.text ?? '')
  return {
    kind: 'message',
    channel: 'email',
    accountId: account.address.toLowerCase(),
    accountLabel: account.address,
    from: (sender?.address ?? '').toLowerCase(),
    contactName: sender?.name?.trim() || undefined,
    externalId: messageId,
    timestamp: mail.date ?? new Date(),
    type: 'text',
    // A subject-only email still says something.
    text: text || (subject !== '(no subject)' ? subject : ''),
    email: { subject, messageId, inReplyTo: mail.inReplyTo, references: references(mail.references) },
  }
}

/**
 * New mail in INBOX since the saved state. The first run only records where the mailbox is, so
 * connecting a mailbox never imports its whole history. Messages are left unread.
 */
export async function fetchNewEmails(
  account: EmailAccount,
  state: MailboxState | null,
): Promise<{ state: MailboxState; emails: FetchedEmail[]; skipped: number }> {
  const imap = imapClient(account)
  try {
    await imap.connect()
  } catch (err) {
    imap.close()
    throw new ChannelError(friendly(err, 'IMAP'), true)
  }
  const lock = await imap.getMailboxLock('INBOX')
  try {
    const mailbox = imap.mailbox
    if (!mailbox) throw new Error('INBOX did not open')
    const uidValidity = String(mailbox.uidValidity)
    if (!state || state.uidValidity !== uidValidity) {
      return { state: { uidValidity, lastUid: Math.max(0, mailbox.uidNext - 1) }, emails: [], skipped: 0 }
    }
    const emails: FetchedEmail[] = []
    let lastUid = state.lastUid
    let skipped = 0
    if (mailbox.uidNext - 1 > state.lastUid) {
      // "n:*" always includes the newest message, even when it is older than n, so filter by uid too.
      for await (const msg of imap.fetch(`${state.lastUid + 1}:*`, { uid: true, source: true }, { uid: true })) {
        if (msg.uid <= state.lastUid || !msg.source) continue
        lastUid = Math.max(lastUid, msg.uid)
        const mail = await simpleParser(msg.source, { skipImageLinks: true })
        if (automatedReason(mail, account.address)) {
          skipped += 1
          continue
        }
        const attachments = mail.attachments
          .filter((a) => a.size <= MAX_ATTACHMENT_BYTES && a.contentDisposition !== 'inline')
          .slice(0, MAX_ATTACHMENTS)
          .map((a) => ({ bytes: new Uint8Array(a.content), mimeType: a.contentType, name: a.filename }))
        emails.push({ uid: msg.uid, message: toMessage(mail, account, msg.uid), attachments })
        if (emails.length >= BATCH) break
      }
    }
    return { state: { uidValidity, lastUid }, emails, skipped }
  } finally {
    lock.release()
    await imap.logout().catch(() => imap.close())
  }
}

export function createEmailAdapter(options: { account: (accountId: string) => Promise<EmailAccount | undefined> }) {
  const transports = new Map<string, { key: string; transport: ReturnType<typeof smtpTransport> }>()
  const transportFor = (accountId: string, account: EmailAccount) => {
    // Rebuilt when the saved settings change, otherwise reused across sends.
    const key = JSON.stringify([account.smtp, account.username, account.password])
    const cached = transports.get(accountId)
    if (cached?.key === key) return cached.transport
    cached?.transport.close()
    const transport = smtpTransport(account)
    transports.set(accountId, { key, transport })
    return transport
  }

  async function sendEmail(message: OutboundEmail) {
    const account = await options.account(message.accountId)
    if (!account) throw new ChannelError('This mailbox is not connected any more', true)
    const domain = account.address.split('@')[1] ?? 'omni.local'
    const messageId = `<${randomUUID()}@${domain}>`
    try {
      await transportFor(message.accountId, account).sendMail({
        from: account.fromName ? { name: account.fromName, address: account.address } : account.address,
        to: message.to,
        subject: message.subject,
        text: message.text,
        messageId,
        inReplyTo: message.inReplyTo,
        references: message.references,
        attachments: message.files.map((f) => ({
          filename: f.name,
          content: Buffer.from(f.bytes),
          contentType: f.mimeType,
        })),
      })
    } catch (err) {
      const code = (err as { responseCode?: number }).responseCode ?? 0
      // 5xx is a refusal (bad address, auth); 4xx and network errors are worth retrying.
      const login = (err as { code?: string }).code === 'EAUTH'
      throw new ChannelError(friendly(err, 'SMTP'), code >= 500 || login, login)
    }
    return { externalId: messageId }
  }

  return {
    channel: 'email',
    // Email arrives by polling, never by webhook.
    verifySignature: () => false,
    parseWebhook: (payload) => {
      const message = payload as InboundMessage & { timestamp: string }
      return [{ ...message, timestamp: new Date(message.timestamp) }]
    },
    sendText: (message) => sendEmail({ ...message, subject: 'Message from us', files: [] }),
    sendEmail,
  } satisfies ChannelAdapter
}
