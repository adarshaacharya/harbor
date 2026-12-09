import { type CommentContext, type CommentJudge, commentReply, judgeCommentMeanings } from '@harbor/ai'
import { ChannelError, type InboundComment } from '@harbor/channels'
import {
  addChatLabels,
  and,
  approvals,
  asc,
  commentRules,
  contactIdentities,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  getProduct,
  gt,
  inboxes,
  isNull,
  labels,
  messages,
  ne,
  notifyTeam,
  or,
  requestApproval,
  socialComments,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { type CommentReplyJob, fillCommentMessage, formatMoney } from '@harbor/shared'
import { adapterFor } from './channel-adapters.ts'
import type { Adapters } from './inbound.ts'

const PRIVATE_REPLY_DAYS = 7
const LABEL = 'from-comment'
/** Someone commenting five times on one post gets one DM, not five. */
const REPEAT_MS = 24 * 60 * 60 * 1000

type Rule = typeof commentRules.$inferSelect

const hasWord = (rule: Rule, text: string) => {
  const lower = text.toLowerCase()
  return rule.keywords.some((k) => lower.includes(k))
}

/**
 * A post's own rules come before rules for every post; older rules before newer ones. A rule matches on one of its
 * words, or when the comment is one it is for by meaning (one Decisions request for every rule that needs it); a
 * rule with neither matches every comment. If the meaning check fails, only the words count.
 */
export async function findRule(
  db: Db,
  c: Pick<InboundComment, 'channel' | 'postId' | 'text'>,
  judge: CommentJudge = judgeCommentMeanings,
) {
  const rules = await db
    .select()
    .from(commentRules)
    .where(
      and(
        eq(commentRules.enabled, true),
        or(isNull(commentRules.channel), eq(commentRules.channel, c.channel)),
        or(isNull(commentRules.postId), eq(commentRules.postId, c.postId)),
      ),
    )
    .orderBy(sql`${commentRules.postId} is null`, asc(commentRules.createdAt))
  const ask = rules.filter((r) => r.meaning && !hasWord(r, c.text))
  const fits = new Set<string>()
  if (ask.length) {
    try {
      const answers = await judge(
        c.text,
        ask.map((r) => r.meaning as string),
      )
      ask.forEach((r, i) => {
        if (answers[i]) fits.add(r.id)
      })
    } catch (err) {
      log.warn('[comments] meaning check failed; matching words only', err)
    }
  }
  return rules.find((r) => (!r.keywords.length && !r.meaning) || hasWord(r, c.text) || fits.has(r.id))
}

async function productFacts(db: Db, productId: string | null) {
  const product = productId ? await getProduct(db, productId) : undefined
  if (!product?.active) return undefined
  const prices = product.variants.map((v) => v.price)
  const stock = product.variants.reduce((n, v) => n + v.stock, 0)
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  const price =
    prices.length === 0
      ? ''
      : low === high
        ? formatMoney(low, product.currency)
        : `${formatMoney(low, product.currency)}–${formatMoney(high, product.currency)}`
  return { name: product.name, price, stock, description: product.description }
}

/**
 * The chat the DM starts: the customer's existing thread on that account, or a new one, labelled so the
 * team can see it came from a comment. Their reply then lands here through the normal inbound path.
 */
async function recordDm(
  db: Db,
  c: InboundComment,
  recipientId: string,
  dm: { text: string; externalId: string; byAi: boolean },
) {
  return db.transaction(async (tx) => {
    const [inbox] = await tx
      .insert(inboxes)
      .values({
        channel: c.channel,
        externalAccountId: c.accountId,
        name: c.channel === 'instagram' ? 'Instagram' : 'Messenger',
      })
      .onConflictDoUpdate({ target: [inboxes.channel, inboxes.externalAccountId], set: { updatedAt: new Date() } })
      .returning()
    if (!inbox) throw new Error('inbox upsert failed')

    const [identity] = await tx
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, c.channel), eq(contactIdentities.externalId, recipientId)))
    let contactId = identity?.contactId
    if (!contactId) {
      const [contact] = await tx
        .insert(contacts)
        .values({ name: c.fromName ?? null })
        .returning({ id: contacts.id })
      if (!contact) throw new Error('contact insert failed')
      contactId = contact.id
      await tx.insert(contactIdentities).values({ contactId, channel: c.channel, externalId: recipientId })
    }

    const [latest] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.inboxId, inbox.id), eq(conversations.contactId, contactId)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1)
    const now = new Date()
    const conversation =
      latest ??
      (await tx.insert(conversations).values({ inboxId: inbox.id, contactId, lastMessageAt: now }).returning()).at(0)
    if (!conversation) throw new Error('conversation insert failed')

    await tx.insert(messages).values([
      {
        conversationId: conversation.id,
        direction: 'outbound',
        senderType: 'system',
        content: `Commented on a post: “${c.text.slice(0, 200)}”`,
        status: 'sent',
        createdAt: new Date(now.getTime() - 1),
      },
      {
        conversationId: conversation.id,
        direction: 'outbound',
        senderType: dm.byAi ? 'ai' : 'user',
        agentKey: dm.byAi ? 'sales' : null,
        content: dm.text,
        externalId: dm.externalId,
        status: 'sent',
        createdAt: now,
      },
    ])
    await tx.insert(labels).values({ name: LABEL, createdBy: 'system' }).onConflictDoNothing()
    await tx
      .update(conversations)
      .set({
        lastMessageAt: now,
        // A private reply does not open a messaging window; the customer's answer does.
        windowExpiresAt: sql`greatest(${conversations.windowExpiresAt}, ${now})`,
      })
      .where(eq(conversations.id, conversation.id))
    await addChatLabels(tx, conversation.id, [LABEL])
    return conversation.id
  })
}

/** Stores a comment and, when a rule matches, sends the commenter one private message. */
export async function processComment(db: Db, adapters: Adapters, c: InboundComment) {
  const [row] = await db
    .insert(socialComments)
    .values({
      channel: c.channel,
      accountId: c.accountId,
      commentId: c.commentId,
      postId: c.postId,
      parentId: c.parentId ?? null,
      fromId: c.from,
      fromName: c.fromName ?? null,
      text: c.text,
      dmStatus: 'skipped',
      createdAt: c.timestamp,
    })
    // Meta can send a comment twice; only a failed attempt is tried again.
    .onConflictDoUpdate({
      target: [socialComments.shopId, socialComments.commentId],
      set: { dmStatus: 'skipped' },
      setWhere: sql`${socialComments.dmStatus} = 'failed'`,
    })
    .returning({ id: socialComments.id })
  if (!row) return

  const skip = (reason: string) =>
    db.update(socialComments).set({ dmError: reason }).where(eq(socialComments.id, row.id))
  if (Date.now() - c.timestamp.getTime() > PRIVATE_REPLY_DAYS * 24 * 60 * 60 * 1000) return skip('Older than 7 days')

  const rule = await findRule(db, c)
  if (!rule) return skip('No rule matched')
  await db.update(socialComments).set({ ruleId: rule.id }).where(eq(socialComments.id, row.id))

  const [recent] = await db
    .select({ id: socialComments.id })
    .from(socialComments)
    .where(
      and(
        eq(socialComments.fromId, c.from),
        eq(socialComments.postId, c.postId),
        eq(socialComments.dmStatus, 'sent'),
        ne(socialComments.id, row.id),
        gt(socialComments.createdAt, new Date(Date.now() - REPEAT_MS)),
      ),
    )
    .limit(1)
  if (recent) return skip('Already sent this person a DM for this post today')

  const product = await productFacts(db, rule.productId)
  const values = commentValues(c.fromName, product)
  // Its rule sends it to the team: no reply, and they see it in the bell and the morning brief.
  if (rule.route === 'team') {
    await notifyTeam(db, {
      kind: 'post',
      actorType: 'system',
      body: `${c.fromName ?? 'Someone'} commented on a post\n“${c.text.slice(0, 300)}”`,
    })
    return db.update(socialComments).set({ dmStatus: 'team', dmError: null }).where(eq(socialComments.id, row.id))
  }
  try {
    const text =
      rule.replyMode === 'ai'
        ? await commentReply({
            text: c.text,
            customerName: c.fromName,
            product: product && {
              name: product.name,
              price: product.price,
              inStock: product.stock > 0,
              description: product.description,
            },
          } satisfies CommentContext)
        : fillCommentMessage(rule.message, values)
    if (!text) throw new Error('The message came out empty')
    // Its rule says ask first: the reply waits on Today for a teammate to edit and send.
    if (rule.route === 'ask') {
      await requestApproval(db, {
        kind: 'comment_reply',
        conversationId: null,
        summary: `${c.fromName ?? 'Someone'} commented: “${c.text.slice(0, 200)}”`,
        text,
        payload: { commentRowId: row.id, fromName: c.fromName },
      })
      return db.update(socialComments).set({ dmStatus: 'held', dmError: null }).where(eq(socialComments.id, row.id))
    }
    await sendCommentReply(db, adapters, c, rule, text, row.id)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await db.update(socialComments).set({ dmStatus: 'failed', dmError: message }).where(eq(socialComments.id, row.id))
    // Network trouble is worth another try; a refusal from Meta is not.
    if (!(err instanceof ChannelError && err.permanent)) throw err
  }
}

/** The values a rule's message fills in: who commented and the product it's about. */
function commentValues(name: string | undefined, product: Awaited<ReturnType<typeof productFacts>>) {
  return {
    name,
    product: product?.name,
    price: product?.price,
    stock: product ? (product.stock > 0 ? `${product.stock} in stock` : 'out of stock') : undefined,
  }
}

/**
 * Answers a comment: the private reply (which opens the chat), the rule's public reply if it has one (best effort),
 * and the DM recorded in the customer's chat. Used for automatic replies and for held ones a teammate approved.
 */
async function sendCommentReply(
  db: Db,
  adapters: Adapters,
  c: InboundComment,
  rule: Rule,
  text: string,
  rowId: string,
) {
  const adapter = await adapterFor(db, adapters, c.channel, c.accountId)
  if (!adapter?.sendPrivateReply) throw new ChannelError(`${c.channel} cannot send private replies`, true)
  const sent = await adapter.sendPrivateReply({ accountId: c.accountId, commentId: c.commentId, text })
  if (rule.publicReply && adapter.replyToComment) {
    const values = commentValues(c.fromName, await productFacts(db, rule.productId))
    // Best effort: the DM is what matters.
    await adapter
      .replyToComment({ commentId: c.commentId, text: fillCommentMessage(rule.publicReply, values) })
      .catch((err) => log.warn('[comments] public reply failed:', err instanceof Error ? err.message : err))
  }
  const conversationId = await recordDm(db, c, sent.recipientId ?? c.from, {
    text,
    externalId: sent.externalId,
    byAi: rule.replyMode === 'ai',
  })
  await db
    .update(socialComments)
    .set({ dmStatus: 'sent', dmError: null, conversationId })
    .where(eq(socialComments.id, rowId))
}

/** A held comment reply a teammate approved (CommentReplyJob): sent now, and the ask marked approved or failed. */
export async function sendApprovedCommentReply(db: Db, adapters: Adapters, job: CommentReplyJob) {
  const [ask] = await db.select().from(approvals).where(eq(approvals.id, job.approvalId))
  const rowId = (ask?.payload as { commentRowId?: string } | undefined)?.commentRowId
  if (ask?.status !== 'applying' || !rowId) return
  const finish = (status: 'approved' | 'failed', error: string | null = null) =>
    db.update(approvals).set({ status, error }).where(eq(approvals.id, ask.id))
  const [comment] = await db.select().from(socialComments).where(eq(socialComments.id, rowId))
  const [rule] = comment?.ruleId ? await db.select().from(commentRules).where(eq(commentRules.id, comment.ruleId)) : []
  if (!comment || !rule) return finish('failed', 'The comment or its rule is gone')
  const inbound: InboundComment = {
    kind: 'comment',
    channel: comment.channel,
    accountId: comment.accountId,
    commentId: comment.commentId,
    postId: comment.postId,
    parentId: comment.parentId ?? undefined,
    from: comment.fromId,
    fromName: comment.fromName ?? undefined,
    text: comment.text,
    timestamp: comment.createdAt,
  }
  try {
    await sendCommentReply(db, adapters, inbound, rule, job.text, comment.id)
    await finish('approved')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await db.update(socialComments).set({ dmStatus: 'failed', dmError: message }).where(eq(socialComments.id, rowId))
    await finish('failed', message)
  }
}
