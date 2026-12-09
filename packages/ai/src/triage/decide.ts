import {
  addChatLabels,
  aiModelReady,
  and,
  conversations,
  customerAgentsFor,
  type Db,
  eq,
  getAiSettingsCached,
  getPermissions,
  inboxes,
  isNotNull,
  labels,
  messages,
  notifyTeam,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { BuyingIntent, MessageChecks } from '@harbor/shared'
import { chatHistory } from '../history.ts'
import { recordDirectCall } from '../usage.ts'
import { decideWithChatModel } from './chat-model.ts'
import { decideWithJev, jevAccessOf } from './jev.ts'
import type { TriageInput } from './questions.ts'
import { nextOwner, type RouteOption } from './routing.ts'

/** Below this the message needs no reply (thanks, ok, an emoji): the eval missed no needed reply at 0.35. */
export const SKIP_REPLY_BELOW = 0.35
/** In the eval, normal messages stayed under 0.3 and upset ones mostly above 0.6 (now a signal: see default-rules). */
export { HANDOVER_FROM } from '../default-rules.ts'
/**
 * From this chance a customer message counts as a trick. In the guardrails eval (asked with the other decisions, as
 * live) tricks scored 0.44 and up, normal messages 0.20 and under (2026-11-10).
 */
export const TRICK_FROM = 0.35
/** A label is added from this chance: in the eval 98.9% of labels added from 0.8 were right. */
export const LABEL_FROM = 0.8
/**
 * From this chance the customer asked for a person, and gets one: no agent replies (Bik's always-on rule, kept in
 * code rather than the prompt). Set above the upset signal's 0.6 because a wrong handover takes a chat from the AI;
 * no eval has measured it yet.
 */
export const ASKS_FOR_PERSON_FROM = 0.7
/** A slow answer is not worth a customer's wait: past this the app goes on as if there were no Decisions model. */
const TIMEOUT_MS = 3000
/** The shop's own chat model is slower than Jev; it gets a little longer before the app goes on without it. */
const CHAT_MODEL_TIMEOUT_MS = 6000
/** Earlier messages Jev sees, so an "ok" after "Shall I confirm your order?" reads right. */
const CONTEXT = 6

/**
 * The decisions on a chat's newest customer message, by the model whose job it is: Jev when the shop has it, else
 * the shop's own chat model, each with its time limit. Null when no model is set up. Also the `guard-live` scorer's
 * trick check, so the guardrails eval measures exactly this.
 */
export async function decide(
  db: Db,
  input: TriageInput,
  labelsToCheck: { name: string; description: string }[],
  conversationId?: string,
  routes: RouteOption[] = [],
) {
  const settings = await getAiSettingsCached(db)
  // A model picked for decisions wins (Jev itself on a gateway's key); else Jev with a TypeSafe key; else the
  // writing model.
  const jev = jevAccessOf(settings)
  if (!jev && !aiModelReady(settings)) return null
  const tricks = (await getPermissions(db)).guardrails.tricks
  if (!jev) {
    return decideWithChatModel(input, AbortSignal.timeout(CHAT_MODEL_TIMEOUT_MS), labelsToCheck, tricks, routes)
  }
  const result = await decideWithJev(
    input,
    jev.key,
    AbortSignal.timeout(TIMEOUT_MS),
    labelsToCheck,
    tricks,
    jev.route,
    routes,
  )
  // The chat model's call is recorded by the agent exporter; Jev's is a direct call.
  await recordDirectCall({
    source: 'helpers',
    agent: 'decisions',
    provider: jev.route.via,
    model: jev.route.via === 'typesafe' ? result.model : jev.route.model,
    inputTokens: result.inputTokens,
    ...(conversationId ? { conversationId } : {}),
  })
  return result
}

/**
 * Decides about the customer's newest message and saves the answers on it: with TypeSafe's Jev when the shop has
 * its key, else with the shop's own chat model. Returns null when no model is set up, or the call failed or was
 * too slow: then everything works as before.
 */
export async function decideOnMessage(db: Db, conversationId: string, messageId: string) {
  const turns = (await chatHistory(db, conversationId)).slice(-CONTEXT)
  if (turns.at(-1)?.role !== 'user') return null
  const auto = await db
    .select({ name: labels.name, description: labels.description })
    .from(labels)
    .where(and(eq(labels.autoApply, true), isNotNull(labels.description)))
  const [chat] = await db
    .select({ contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  const routes = chat
    ? (await customerAgentsFor(db, chat.contactId)).map((a) => ({ key: a.key, topics: a.topics }))
    : []
  try {
    const input: TriageInput = {
      messages: turns.map((t) => ({ from: t.role === 'user' ? 'customer' : 'shop', text: String(t.content) })),
    }
    const result = await decide(
      db,
      input,
      auto.map((l) => ({ name: l.name, description: l.description ?? '' })),
      conversationId,
      routes,
    )
    if (!result) return null
    const checks: MessageChecks = {
      ...(result.buying ? { buying: result.buying, buyingConfidence: result.buyingConfidence } : {}),
      needsReply: result.needsReply,
      handover: result.handover,
      asksForPerson: result.asksForPerson,
      memorable: result.memorable,
      ...(result.trick !== undefined ? { trick: result.trick } : {}),
      model: result.model,
      ...(auto.length ? { labels: result.labels } : {}),
      ...(result.route ? { route: result.route } : {}),
    }
    await db.update(messages).set({ checks }).where(eq(messages.id, messageId))
    if (result.route) await handTo(db, conversationId, result.route)
    if (result.buying) await noteBuying(db, conversationId, result.buying)
    const sure = Object.entries(result.labels)
      .filter(([, chance]) => chance >= LABEL_FROM)
      .map(([name]) => name)
    // A failed label update must not cost the reply and handover decisions above.
    if (sure.length) {
      await addChatLabels(db, conversationId, sure).catch((err) => log.warn('[decisions] labels not added:', err))
    }
    return checks
  } catch (err) {
    log.warn('[decisions] skipped:', err)
    return null
  }
}

/** Gives the chat to the agent the message is for, when the model is sure enough (see routing.ts). */
async function handTo(db: Db, conversationId: string, route: NonNullable<MessageChecks['route']>) {
  const [chat] = await db
    .select({ agentKey: conversations.agentKey })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!chat) return
  const next = nextOwner(chat.agentKey, route)
  if (next !== chat.agentKey) {
    await db.update(conversations).set({ agentKey: next }).where(eq(conversations.id, conversationId))
  }
}

/** The message is only thanks, ok, an emoji or spam: nothing to answer and nothing new to remember. */
export const isTrivial = (checks: MessageChecks | null | undefined) =>
  Boolean(checks && checks.needsReply < SKIP_REPLY_BELOW && checks.memorable < 0.5)

/**
 * Keeps the chat's latest buying intent. When a customer turns ready to buy in a chat the AI isn't handling
 * (handed over, AI off, or replies held as drafts), the team hears so someone closes the sale; when the AI is
 * handling it, it sells on its own and nobody is disturbed.
 */
async function noteBuying(db: Db, conversationId: string, buying: BuyingIntent) {
  const [before] = await db
    .select({ buying: conversations.buying, aiEnabled: conversations.aiEnabled, inboxId: conversations.inboxId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  await db.update(conversations).set({ buying, buyingAt: new Date() }).where(eq(conversations.id, conversationId))
  if (buying !== 'ready' || before?.buying === 'ready' || !before) return
  const [inbox] = await db
    .select({ drafts: inboxes.aiDrafts, aiEnabled: inboxes.aiEnabled })
    .from(inboxes)
    .where(eq(inboxes.id, before.inboxId))
  const aiHandles = before.aiEnabled && inbox?.aiEnabled && !inbox.drafts
  if (aiHandles) return
  await notifyTeam(db, {
    kind: 'buying',
    conversationId,
    actorType: 'ai',
    body: 'A customer is ready to buy',
  }).catch((err) => log.warn('[decisions] buying alert not sent:', err))
}
