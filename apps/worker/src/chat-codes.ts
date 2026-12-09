import { metaAdapter, whatsAppTemplatesFor } from '@harbor/channels'
import {
  and,
  CODE_LIMITS,
  checkTypedCode,
  type Db,
  eq,
  failCode,
  makeCode,
  maskTarget,
  messages,
  messageTemplates,
  metaCredentials,
  workspaceSettings,
} from '@harbor/db'
import { emailConfigured } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'
import type { CodeSendJob, TemplateComponent } from '@harbor/shared'

/**
 * The shop's WhatsApp message for one-time codes: Meta's authentication template, whose words Meta fixes ("<code>
 * is your verification code.", a line not to share it, when it expires) with a button that copies the code.
 * Created on the shop's account the first time it's needed; Meta approves it before it can be sent.
 */
export const CODE_TEMPLATE = { name: 'verification_code', language: 'en_US' }

const CODE_TEMPLATE_PARTS = [
  { type: 'BODY', add_security_recommendation: true },
  { type: 'FOOTER', code_expiration_minutes: CODE_LIMITS.minutes },
  { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
]

type Credentials = NonNullable<Awaited<ReturnType<typeof metaCredentials>>>

class NotSent extends Error {}

/** Makes sure the shop's WhatsApp account has the code message, asking Meta for it once. */
async function ensureCodeTemplate(db: Db, credentials: Credentials) {
  const [saved] = await db
    .select({ status: messageTemplates.status })
    .from(messageTemplates)
    .where(and(eq(messageTemplates.name, CODE_TEMPLATE.name), eq(messageTemplates.language, CODE_TEMPLATE.language)))
  if (saved) return saved.status
  const templates = whatsAppTemplatesFor(credentials)
  let remote: { id: string; status: string; components: TemplateComponent[] }
  try {
    const created = await templates.create({
      ...CODE_TEMPLATE,
      category: 'AUTHENTICATION',
      components: CODE_TEMPLATE_PARTS,
    })
    remote = { ...created, components: [] }
  } catch (err) {
    // Already on the account (made before, or by hand): use that one.
    const found = (await templates.list()).find(
      (t) => t.name === CODE_TEMPLATE.name && t.language === CODE_TEMPLATE.language,
    )
    if (!found) throw err
    remote = found
  }
  await db
    .insert(messageTemplates)
    .values({
      externalId: remote.id,
      ...CODE_TEMPLATE,
      category: 'AUTHENTICATION',
      status: remote.status,
      components: remote.components,
    })
    .onConflictDoNothing()
  return remote.status
}

/**
 * Makes one code and sends it, by WhatsApp (the shop's code message) or email. The code lives only here: the
 * row keeps its hash. When it can't go out, the row says why, and so does a line in the chat for the team.
 */
export async function sendChatCode(db: Db, job: CodeSendJob) {
  const credentials = await metaCredentials(db, 'whatsapp')
  const templateStatus = credentials?.businessAccountId
    ? await ensureCodeTemplate(db, credentials).catch((err) => {
        log.warn('[codes] WhatsApp code message not set up', err instanceof Error ? err.message : err)
        return null
      })
    : null
  if (!job.codeId) return
  const made = await makeCode(db, job.codeId)
  if (!made) return
  const { code, row } = made
  try {
    if (row.via === 'whatsapp') {
      const send = credentials && metaAdapter('whatsapp', credentials).sendTemplate
      if (!send || templateStatus !== 'APPROVED') throw new NotSent('WhatsApp hasn’t approved the code message yet')
      await send({
        accountId: credentials.accountId,
        to: row.target.replace(/\D/g, ''),
        ...CODE_TEMPLATE,
        params: { header: [], body: [code], button: [code] },
      })
    } else {
      if (!emailConfigured) throw new NotSent('email isn’t set up')
      const [shop] = await db.select({ name: workspaceSettings.name }).from(workspaceSettings)
      const from = shop?.name ?? 'The shop'
      await sendMail({
        to: row.target,
        subject: `${code} is your code for ${from}`,
        from,
        lines: [
          `Your code is ${code}.`,
          `It works for ${CODE_LIMITS.minutes} minutes. If you didn’t ask for it, you can ignore this email.`,
        ],
      })
    }
  } catch (err) {
    const why = err instanceof NotSent ? err.message : 'sending failed'
    log.warn('[codes] not sent', err instanceof Error ? err.message : err)
    await failCode(db, row.id, why)
    await db.insert(messages).values({
      conversationId: row.conversationId,
      direction: 'outbound',
      senderType: 'system',
      content: `The code to ${maskTarget(row.via, row.target)} didn’t go out: ${why}`,
      status: 'sent',
    })
  }
}

/**
 * A message that is only a code, in a chat waiting for one: checked here before the AI answers, with a line in the
 * chat for the team. The AI hears how it went from codeNote.
 */
export async function checkCodeMessage(db: Db, conversationId: string, text: string) {
  const check = await checkTypedCode(db, { conversationId, text })
  if (!check) return
  const line =
    check.result === 'verified'
      ? `Verified with a code to ${check.to}`
      : check.result === 'expired'
        ? `The code to ${check.to} had expired`
        : `Wrong code for ${check.to}${check.triesLeft ? ` · ${check.triesLeft} ${check.triesLeft === 1 ? 'try' : 'tries'} left` : ' · no tries left'}`
  await db
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'system', content: line, status: 'sent' })
}
