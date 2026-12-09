import {
  and,
  CODE_LIMITS,
  type CodeVia,
  chatCodes,
  contacts,
  eq,
  getDb,
  messageTemplates,
  metaCredentials,
  orders,
  requestCode,
  requireShopId,
  workspaceSettings,
} from '@harbor/db'
import { emailConfigured } from '@harbor/env'
import { type CodeSendJob, QUEUES, standardPhone } from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { jobQueue } from './job-queue.ts'

type ToolContext = { requestContext?: { get(key: string): unknown } }
const fromContext = (context: ToolContext, key: 'conversationId' | 'contactId') => {
  const id = context.requestContext?.get(key)
  if (typeof id !== 'string') throw new Error(`${key} missing from request context`)
  return id
}
const isTest = (context: ToolContext) => context.requestContext?.get('test') === true

/** The shop's WhatsApp code message, as the worker sets it up (apps/worker chat-codes.ts). */
const CODE_TEMPLATE = 'verification_code'

/** Whether codes can go by WhatsApp: a WhatsApp number with its code message approved by Meta. */
async function whatsappCodes() {
  const db = getDb()
  const [template] = await db
    .select({ status: messageTemplates.status })
    .from(messageTemplates)
    .where(eq(messageTemplates.name, CODE_TEMPLATE))
  const credentials = await metaCredentials(db, 'whatsapp')
  // Not asked of Meta yet: the worker asks now, so it's there for the next customer.
  if (!template && credentials?.businessAccountId)
    await jobQueue().send(QUEUES.codeSend, { shopId: requireShopId() } satisfies CodeSendJob, {
      singletonKey: 'code-template',
      singletonSeconds: 3600,
    })
  return Boolean(credentials && template?.status === 'APPROVED')
}

/** Waits for the worker to send the code (a few seconds at most), so the reply can say whether it went. */
async function sentOrWhy(id: string) {
  const db = getDb()
  for (let i = 0; i < 24; i++) {
    const [row] = await db
      .select({ sentAt: chatCodes.sentAt, error: chatCodes.error })
      .from(chatCodes)
      .where(eq(chatCodes.id, id))
    if (row?.error) return row.error
    if (row?.sentAt) return null
    await new Promise((r) => setTimeout(r, 500))
  }
  return null
}

export const sendCodeTool = createTool({
  id: 'send-code',
  description:
    'Prove who the customer is with a one-time code, before showing them their orders or changing one that ' +
    "check-orders doesn't list. The code goes to the phone on their order (by WhatsApp) or to their email, and " +
    'they type it back here; it is checked for you. Give the order number they mention, or the phone or email ' +
    'they give, or nothing to use what their profile has.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1).optional().describe('An order number the customer gave'),
    phone: z.string().min(5).max(40).optional().describe('A phone number exactly as the customer wrote it'),
    email: z.string().min(3).max(200).optional().describe('An email exactly as the customer wrote it'),
    by: z.enum(['whatsapp', 'email']).optional().describe('Only when the customer asks for one way'),
  }),
  outputSchema: z.object({ sent: z.boolean(), to: z.string().optional(), note: z.string() }),
  execute: async ({ orderNumber, phone, email, by }, context) => {
    const minutes = CODE_LIMITS.minutes
    if (isTest(context))
      return { sent: true, to: 'WhatsApp ending 410', note: `Test run: no code sent. It works for ${minutes} minutes.` }
    const db = getDb()
    const conversationId = fromContext(context, 'conversationId')
    const contactId = fromContext(context, 'contactId')
    const [shop] = await db.select({ country: workspaceSettings.country }).from(workspaceSettings)
    const [me] = await db
      .select({ phone: contacts.phone, email: contacts.email })
      .from(contacts)
      .where(eq(contacts.id, contactId))
    // The order's own phone and email, when they gave its number: a missing order reads the same as no way to send.
    const [order] = orderNumber
      ? await db
          .select({ phone: orders.phone, email: contacts.email })
          .from(orders)
          .leftJoin(contacts, eq(contacts.id, orders.contactId))
          .where(and(eq(orders.number, orderNumber)))
      : []
    const toPhone = standardPhone(phone ?? order?.phone ?? (orderNumber ? null : me?.phone), shop?.country)
    const toEmail = (email ?? order?.email ?? (orderNumber ? null : me?.email))?.trim().toLowerCase()
    const ways: { via: CodeVia; target: string }[] = []
    if (toPhone && (await whatsappCodes())) ways.push({ via: 'whatsapp', target: toPhone })
    if (toEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail) && emailConfigured)
      ways.push({ via: 'email', target: toEmail })
    const way = ways.find((w) => w.via === by) ?? ways[0]
    if (!way)
      return {
        sent: false,
        note: "A code can't go that way. Ask for the phone or email on their orders, or open one order with find-order.",
      }
    const asked = await requestCode(db, { conversationId, contactId, ...way })
    if (!asked.ok) return { sent: false, note: asked.why }
    await jobQueue().send(QUEUES.codeSend, { shopId: requireShopId(), codeId: asked.id } satisfies CodeSendJob, {
      retryLimit: 0,
    })
    const why = await sentOrWhy(asked.id)
    if (why) {
      const other = ways.find((w) => w.via !== way.via)
      return {
        sent: false,
        note: `The code didn't go out (${why}).${other ? ` It can go by ${other.via === 'email' ? 'email' : 'WhatsApp'} instead.` : ' Use find-order instead.'}`,
      }
    }
    const other = ways.find((w) => w.via !== way.via)
    return {
      sent: true,
      to: asked.to,
      note: `Tell them a ${CODE_LIMITS.digits}-digit code went to ${asked.to} and to type it here; it works for ${minutes} minutes.${other ? ` It can also go by ${other.via === 'email' ? 'email' : 'WhatsApp'} if they ask.` : ''}`,
    }
  },
})
