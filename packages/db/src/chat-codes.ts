import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { env } from '@harbor/env'
import { and, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { chatCodes } from './schema.ts'

/**
 * One-time codes that prove a customer owns a phone or an email, as Intercom Fin and Zendesk do by email and
 * Manifest does with the phone on an order: the code goes there (WhatsApp or email) and the customer types it back
 * in the chat. Checked here in code; the AI never sees a code. Each limit keeps strangers from guessing codes or
 * running up the shop's WhatsApp bill.
 */
export const CODE_LIMITS = {
  digits: 6,
  /** A code works this long. */
  minutes: 10,
  /** Wrong tries on one code before it's used up. */
  tries: 3,
  /** Before another code can be sent in the same chat. */
  resendSeconds: 30,
  perChatHour: 3,
  perTargetDay: 5,
  /** Across the shop, so no one can make it send codes all day. */
  perShopHour: 30,
  /** A verified phone or email stays open to the chat this long. */
  verifiedHours: 24,
}

export type CodeVia = 'whatsapp' | 'email'

/** How a code's destination is shown: the last three digits of a phone, the first letter and domain of an email. */
export function maskTarget(via: CodeVia, target: string) {
  if (via === 'whatsapp') return `WhatsApp ending ${target.replace(/\D/g, '').slice(-3)}`
  const [name = '', domain = ''] = target.split('@')
  return `${name.slice(0, 1)}•••@${domain}`
}

const hash = (id: string, code: string) =>
  createHmac('sha256', env.BETTER_AUTH_SECRET).update(`chat-code:${id}:${code}`).digest('hex')

export type CodeRequest = { ok: true; id: string; to: string } | { ok: false; why: string }

/** Asks for a code to go to a phone or email for this chat; the worker makes and sends it. */
export async function requestCode(
  db: Db,
  input: { conversationId: string; contactId: string; via: CodeVia; target: string },
): Promise<CodeRequest> {
  const L = CODE_LIMITS
  const count = async (where: ReturnType<typeof and>, since: number) => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(chatCodes)
      .where(and(where, gte(chatCodes.createdAt, new Date(Date.now() - since))))
    return row?.n ?? 0
  }
  const [last] = await db
    .select({ createdAt: chatCodes.createdAt })
    .from(chatCodes)
    .where(eq(chatCodes.conversationId, input.conversationId))
    .orderBy(desc(chatCodes.createdAt))
    .limit(1)
  if (last && Date.now() - last.createdAt.getTime() < L.resendSeconds * 1000)
    return { ok: false, why: `A code went out just now. Another can go in ${L.resendSeconds} seconds.` }
  const [inChat, toTarget, inShop] = await Promise.all([
    count(and(eq(chatCodes.conversationId, input.conversationId)), 3_600_000),
    count(and(eq(chatCodes.target, input.target)), 86_400_000),
    count(and(sql`true`), 3_600_000),
  ])
  if (inChat >= L.perChatHour || toTarget >= L.perTargetDay || inShop >= L.perShopHour)
    return { ok: false, why: 'Too many codes lately. Try again later, or a teammate can help.' }
  const [row] = await db.insert(chatCodes).values(input).returning({ id: chatCodes.id })
  if (!row) throw new Error('chat code insert failed')
  return { ok: true, id: row.id, to: maskTarget(input.via, input.target) }
}

/** The worker makes the code just before sending it, keeping only its hash. Null when it was already made. */
export async function makeCode(db: Db, id: string) {
  const code = String(randomInt(0, 10 ** CODE_LIMITS.digits)).padStart(CODE_LIMITS.digits, '0')
  const [row] = await db
    .update(chatCodes)
    .set({
      codeHash: hash(id, code),
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + CODE_LIMITS.minutes * 60_000),
    })
    .where(and(eq(chatCodes.id, id), isNull(chatCodes.codeHash)))
    .returning()
  return row ? { code, row } : null
}

/** The code didn't go out: kept with why, so the AI and the team know. */
export async function failCode(db: Db, id: string, error: string) {
  await db.update(chatCodes).set({ error, expiresAt: new Date() }).where(eq(chatCodes.id, id))
}

/** The latest code sent in this chat that can still be typed back. */
async function openCode(db: Db, conversationId: string) {
  const [row] = await db
    .select()
    .from(chatCodes)
    .where(
      and(
        eq(chatCodes.conversationId, conversationId),
        isNotNull(chatCodes.codeHash),
        isNull(chatCodes.verifiedAt),
        isNull(chatCodes.error),
        gte(chatCodes.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    )
    .orderBy(desc(chatCodes.createdAt))
    .limit(1)
  return row && row.tries < CODE_LIMITS.tries ? row : undefined
}

/** A message that is only a code: six digits, maybe split by a space or dash. */
const CODE_TEXT = /^\s*(\d{3})[\s-]?(\d{3})\s*$/

export type ChatCodeCheck =
  | { result: 'verified'; to: string }
  | { result: 'wrong'; triesLeft: number; to: string }
  | { result: 'expired'; to: string }

/** A message in a chat waiting for a code: checked here when it looks like one; null when it isn't one. */
export async function checkTypedCode(db: Db, { conversationId, text }: { conversationId: string; text: string }) {
  const typed = CODE_TEXT.exec(text)
  if (!typed) return null
  const row = await openCode(db, conversationId)
  if (!row?.codeHash) return null
  const to = maskTarget(row.via, row.target)
  if (row.expiresAt && row.expiresAt < new Date()) return { result: 'expired', to } satisfies ChatCodeCheck
  const expected = Buffer.from(row.codeHash)
  const given = Buffer.from(hash(row.id, `${typed[1]}${typed[2]}`))
  if (expected.length === given.length && timingSafeEqual(expected, given)) {
    await db.update(chatCodes).set({ verifiedAt: new Date() }).where(eq(chatCodes.id, row.id))
    return { result: 'verified', to } satisfies ChatCodeCheck
  }
  const [after] = await db
    .update(chatCodes)
    .set({ tries: sql`${chatCodes.tries} + 1` })
    .where(eq(chatCodes.id, row.id))
    .returning({ tries: chatCodes.tries })
  return {
    result: 'wrong',
    triesLeft: Math.max(0, CODE_LIMITS.tries - (after?.tries ?? CODE_LIMITS.tries)),
    to,
  } satisfies ChatCodeCheck
}

/** A code this chat is waiting for, for the website's code box: where it went and when another can go. */
export async function waitingCode(db: Db, conversationId: string) {
  const row = await openCode(db, conversationId)
  if (!row?.expiresAt || row.expiresAt < new Date()) return null
  return {
    to: maskTarget(row.via, row.target),
    resendAt: new Date(row.createdAt.getTime() + CODE_LIMITS.resendSeconds * 1000),
  }
}

/** The phones and emails this chat proved with a code lately: their orders are open to it. */
export async function verifiedTargets(db: Db, conversationId: string) {
  return db
    .select({ via: chatCodes.via, target: chatCodes.target })
    .from(chatCodes)
    .where(
      and(
        eq(chatCodes.conversationId, conversationId),
        isNotNull(chatCodes.verifiedAt),
        gte(chatCodes.verifiedAt, new Date(Date.now() - CODE_LIMITS.verifiedHours * 3_600_000)),
      ),
    )
}

/** What the AI should know about codes in this chat: one waiting, just checked, or one that didn't go out. */
export async function codeNote(db: Db, conversationId: string) {
  const [row] = await db
    .select()
    .from(chatCodes)
    .where(
      and(eq(chatCodes.conversationId, conversationId), gte(chatCodes.createdAt, new Date(Date.now() - 3_600_000))),
    )
    .orderBy(desc(chatCodes.createdAt))
    .limit(1)
  if (!row) return ''
  const to = maskTarget(row.via, row.target)
  if (row.verifiedAt)
    return `The customer proved ${to} with a one-time code: the orders on it are open to you now (check-orders lists them).`
  if (row.error) return `The one-time code to ${to} didn't go out (${row.error}). Offer the other way, or find-order.`
  if (row.tries >= CODE_LIMITS.tries)
    return `The customer typed the wrong code ${CODE_LIMITS.tries} times. Don't send another; a teammate can help.`
  if (row.expiresAt && row.expiresAt < new Date())
    return `The code to ${to} has expired. Offer to send a new one (send-code).`
  if (row.tries > 0)
    return `The customer typed a wrong code (${CODE_LIMITS.tries - row.tries} ${CODE_LIMITS.tries - row.tries === 1 ? 'try' : 'tries'} left). Ask them to check it and type it again.`
  return `A one-time code went to ${to}; waiting for the customer to type it here. It is checked for you; never ask them to read it out to you in other words.`
}
