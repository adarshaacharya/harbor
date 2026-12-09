import {
  addGoalEvent,
  and,
  contacts,
  deliverAiMessage,
  desc,
  eq,
  type Goal,
  getDb,
  goalEvents,
  goals,
  gt,
  inShop,
  messages,
  messageTemplates,
  routines,
} from '@harbor/db'
import { log } from '@harbor/log'
import { QUEUES, renderTemplate, type SendMessageJob, templateVariables } from '@harbor/shared'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { templateValues } from '../copilot.ts'
import { jobQueue } from '../job-queue.ts'
import { generateReply } from '../reply.ts'
import { finishGoal } from './finish.ts'
import { afterMessage, checkGoal, goalChat, sentThisTurn } from './gates.ts'
import { goalRef, HOUR, later, type Plan, turnEnd, turnSchema, WAIT_STEP, wakeSchema, wokeSchema } from './plan.ts'

const loadGoal = async (goalId: string) => (await getDb().select().from(goals).where(eq(goals.id, goalId)))[0]

/** Runs a step's work in its shop and on its goal; a goal that ended meanwhile has nothing left to do. */
async function onGoal(input: z.infer<typeof goalRef>, work: (goal: Goal) => Promise<Plan>) {
  const ref = { goalId: input.goalId, shopId: input.shopId }
  return inShop(ref.shopId, async () => {
    const goal = await loadGoal(ref.goalId)
    const plan: Plan = goal?.status === 'active' ? await work(goal) : { type: 'over' }
    return { ...ref, plan }
  })
}

/** A step that failed tries again in an hour instead of losing the follow-up. */
async function orRetry(goalId: string, work: () => Promise<Plan>): Promise<Plan> {
  try {
    return await work()
  } catch (err) {
    const note = err instanceof Error ? err.message.slice(0, 200) : 'failed'
    log.error(`[follow-up] ${goalId}: ${note}`)
    return later(HOUR, `Step failed, retrying in an hour: ${note}`)
  }
}

/**
 * Waits until something wakes the follow-up (run.ts, sweeper.ts): its time came, or it should end. Waiting is a suspended
 * run, a row in the database, so it survives restarts and costs nothing for days.
 */
const waitStep = createStep({
  id: WAIT_STEP[1],
  inputSchema: goalRef,
  outputSchema: wokeSchema,
  suspendSchema: z.object({ dueAt: z.string().nullable() }),
  resumeSchema: wakeSchema,
  execute: async ({ inputData, resumeData, suspend }) => {
    const ref = { goalId: inputData.goalId, shopId: inputData.shopId }
    const goal = await inShop(ref.shopId, () => loadGoal(ref.goalId))
    if (goal?.status !== 'active') return { ...ref, wake: { kind: 'over' as const } }
    if (!resumeData) return suspend({ dueAt: goal.nextCheckAt?.toISOString() ?? null })
    return { ...ref, wake: resumeData }
  },
})

/** The checks code keeps before the AI may write (gates.ts). An ending passes straight through. */
const checkStep = createStep({
  id: 'check',
  inputSchema: wokeSchema,
  outputSchema: turnSchema,
  execute: async ({ inputData: { wake, ...ref } }) => {
    if (wake.kind === 'over') return { ...ref, plan: { type: 'over' as const } }
    if (wake.kind === 'end') {
      const { kind: _, ...ending } = wake
      return { ...ref, plan: { type: 'end' as const, ...ending } }
    }
    return onGoal(ref, checkGoal)
  },
})

/**
 * What the AI has done on the goal so far, as facts code knows: how many messages, how long ago the last went out,
 * and whether the customer wrote since. Left to read the times off the chat, the AI misjudged how long it had waited.
 */
async function sentSoFar(goal: Goal, conversationId: string) {
  if (!goal.attempts) return 'No message for it yet.'
  const db = getDb()
  const [last] = await db
    .select({ at: goalEvents.createdAt })
    .from(goalEvents)
    .where(and(eq(goalEvents.goalId, goal.id), eq(goalEvents.kind, 'messaged')))
    .orderBy(desc(goalEvents.createdAt))
    .limit(1)
  if (!last) return `You have sent ${goal.attempts} message(s) for it.`
  const [reply] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'inbound'),
        gt(messages.createdAt, last.at),
      ),
    )
    .limit(1)
  const hours = Math.max(1, Math.round((Date.now() - last.at.getTime()) / HOUR))
  return `You have sent ${goal.attempts} of ${goal.maxAttempts} message(s) for it; the last one ${hours} hour(s) ago, and the customer ${reply ? 'has written since' : 'hasn’t written since'}.`
}

/** The sales AI looks at the chat for the follow-up, then messages, waits, finishes or gives up (goal-tools.ts). */
const nudgeStep = createStep({
  id: 'nudge',
  inputSchema: turnSchema,
  outputSchema: turnSchema,
  execute: ({ inputData, tracingContext }) =>
    onGoal(inputData, (goal) =>
      orRetry(goal.id, async () => {
        const chat = await goalChat(goal)
        if (!chat) return { type: 'end', status: 'cancelled', outcome: 'The chat no longer exists' }
        const since = inputData.plan.type === 'nudge' ? inputData.plan.since : new Date().toISOString()
        if (await sentThisTurn(goal.id, since)) return afterMessage(goal, chat, goal.attempts + 1)

        const { conversation, channel } = chat
        const result = await generateReply({
          conversationId: conversation.id,
          contactId: conversation.contactId,
          channel,
          note: `[Goal check: "${goal.objective}". ${await sentSoFar(goal, conversation.id)} Decide the next step.]`,
          // One check of the goal: a rerun of this wake (a restart) doesn't repeat what the AI did in it.
          runKey: `goal:${goal.id}:${goal.nextCheckAt?.toISOString() ?? since}`,
          goal: {
            id: goal.id,
            objective: goal.objective,
            kind: goal.kind,
            attempt: goal.attempts + 1,
            maxAttempts: goal.maxAttempts,
          },
          tracingContext,
        })
        const { goalDecision: decision, traceId } = result
        const text = result.text.trim()
        // Done with a message (a last reminder, a thank-you) sends it first, then ends. A nudge that is no longer
        // needed sends nothing: the customer said no or settled it, and anything more would be unasked for.
        if (decision?.type === 'done' && (!text || goal.kind === 'nudge'))
          return { type: 'end', status: 'done', outcome: decision.outcome, traceId }
        if (decision?.type === 'give_up') return { type: 'end', status: 'failed', outcome: decision.reason, traceId }
        if (decision?.type === 'wait') return { ...later(decision.hours * HOUR, decision.reason), traceId }
        if (!text) return { ...later(goal.gapHours * HOUR, 'The AI had nothing to send'), traceId }

        const delivery = await deliverAiMessage(getDb(), jobQueue(), {
          kind: 'nudge',
          conversationId: conversation.id,
          text,
          photos: result.photos,
          cards: result.cards,
          traceId,
          goalId: goal.id,
          memoryMessageId: result.memoryMessageId,
        })
        await addGoalEvent(
          getDb(),
          goal.id,
          delivery.held ? 'waiting' : 'messaged',
          delivery.held ? `Draft waiting for a teammate’s OK: ${text.slice(0, 240)}` : text.slice(0, 280),
          { messageId: delivery.messageId, aiTraceId: traceId },
        )
        const sent = goal.attempts + 1
        if (decision?.type === 'done') return { type: 'end', status: 'done', outcome: decision.outcome, sent, traceId }
        return { ...afterMessage(goal, chat, sent), traceId }
      }),
    ),
})

/**
 * Past Meta's 24-hour window the AI can't write freely. A routine with an approved WhatsApp template sends that,
 * its blanks filled by the AI from what the follow-up is about; otherwise the team is told even if the routine says
 * "never tell me", because the customer asked for this message and would otherwise never get it.
 */
const templateStep = createStep({
  id: 'template',
  inputSchema: turnSchema,
  outputSchema: turnSchema,
  execute: ({ inputData }) =>
    onGoal(inputData, (goal) =>
      orRetry(goal.id, async () => {
        const db = getDb()
        const chat = await goalChat(goal)
        if (!chat) return { type: 'end', status: 'cancelled', outcome: 'The chat no longer exists' }
        const since = inputData.plan.type === 'template' ? inputData.plan.since : new Date().toISOString()
        if (await sentThisTurn(goal.id, since)) return afterTemplate(goal, goal.attempts + 1)

        const [routine] = goal.routineId
          ? await db.select({ followUp: routines.followUp }).from(routines).where(eq(routines.id, goal.routineId))
          : []
        const templateId = chat.channel === 'whatsapp' ? routine?.followUp?.template : null
        const [template] = templateId
          ? await db
              .select()
              .from(messageTemplates)
              .where(and(eq(messageTemplates.id, templateId), eq(messageTemplates.status, 'APPROVED')))
          : []
        if (!template) {
          const outcome =
            chat.channel === 'whatsapp'
              ? 'Over 24 hours since they last wrote, so WhatsApp needs a template. Pick one for this routine on the Routines page, or send one from the chat.'
              : "Meta's 24-hour window closed, so the AI can't message them here. Reply from the chat when they write again."
          return { type: 'end', status: 'failed', outcome, tell: true }
        }
        const part = (type: string) => template.components.find((c) => c.type === type)
        const header = part('HEADER')
        const headerBlanks = header && (!header.format || header.format === 'TEXT') ? templateVariables(header.text) : 0
        const bodyBlanks = templateVariables(part('BODY')?.text)
        const [contact] = await db
          .select({ name: contacts.name })
          .from(contacts)
          .where(eq(contacts.id, chat.conversation.contactId))
        const params =
          headerBlanks || bodyBlanks
            ? await templateValues({
                template: renderTemplate(template.components, { header: [], body: [] }),
                header: headerBlanks,
                body: bodyBlanks,
                about: goal.objective,
                customer: contact?.name ?? null,
              })
            : { header: [], body: [] }
        const [message] = await db
          .insert(messages)
          .values({
            conversationId: chat.conversation.id,
            direction: 'outbound',
            senderType: 'ai',
            content: renderTemplate(template.components, params),
            template: { name: template.name, language: template.language, params },
            status: 'pending',
          })
          .returning({ id: messages.id })
        if (!message) throw new Error('The template message was not saved')
        await jobQueue().send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
        await addGoalEvent(db, goal.id, 'messaged', `WhatsApp template “${template.name}”`, { messageId: message.id })
        return afterTemplate(goal, goal.attempts + 1)
      }),
    ),
})

/** A template is the customer's to answer: like any last message, it ends a follow-up with nothing to wait for. */
const afterTemplate = (goal: Goal, sent: number): Plan =>
  sent >= goal.maxAttempts && goal.stopWhen.length === 0
    ? { type: 'end', status: 'done', outcome: 'Sent the WhatsApp template', sent }
    : { type: 'later', at: new Date(Date.now() + goal.gapHours * HOUR).toISOString(), sent }

/** Saves the turn's outcome on the goal: when to look again, or how it ended. */
const applyStep = createStep({
  id: 'apply',
  inputSchema: turnSchema,
  outputSchema: turnEnd,
  execute: async ({ inputData: { goalId, shopId, plan } }) => {
    const ended = await inShop(shopId, async () => {
      const db = getDb()
      if (plan.type === 'later' || plan.type === 'end') {
        if (plan.sent !== undefined) {
          await db
            .update(goals)
            .set({ attempts: plan.sent })
            .where(and(eq(goals.id, goalId), eq(goals.status, 'active')))
        }
      }
      if (plan.type === 'later') {
        await db
          .update(goals)
          .set({ nextCheckAt: plan.at ? new Date(plan.at) : null })
          .where(and(eq(goals.id, goalId), eq(goals.status, 'active')))
        if (plan.note) await addGoalEvent(db, goalId, 'waiting', plan.note, { aiTraceId: plan.traceId })
        return false
      }
      if (plan.type === 'end') {
        const goal = await loadGoal(goalId)
        if (goal?.status === 'active') await finishGoal(goal, { ...plan, aiTraceId: plan.traceId })
      }
      return true
    })
    return { goalId, shopId, ended }
  },
})

/** One turn: wait to be woken, check, let the AI (or a template) message, save what happens next. */
const turnWorkflow = createWorkflow({
  id: WAIT_STEP[0],
  inputSchema: goalRef,
  outputSchema: turnEnd,
})
  .then(waitStep)
  .then(checkStep)
  .branch([
    [async ({ inputData }) => inputData.plan.type === 'nudge', nudgeStep],
    [async ({ inputData }) => inputData.plan.type === 'template', templateStep],
  ])
  // The branch that ran, or the check's own plan (wait longer, or end) when neither had to.
  .map(
    async ({ inputData, getStepResultAsync }) => inputData.nudge ?? inputData.template ?? getStepResultAsync(checkStep),
    {
      // A fixed id, so a run cut off here is restarted by another process at the same place.
      id: 'pick-plan',
    },
  )
  .then(applyStep)
  .commit()

/**
 * A follow-up with a customer, from start to end: the sales AI works on a goal (collect a payment, confirm a COD
 * order, tell them a product is back) across hours or days, turn by turn, until it is reached, stopped, or runs out
 * of messages or time. One run per goal, with the goal's id as the run id; `goals` keeps the shop's record of it.
 * A run cut off mid-turn is restarted on worker boot; the message steps check first that they didn't already send.
 */
export const followUpWorkflow = createWorkflow({
  id: 'follow-up',
  inputSchema: goalRef,
  outputSchema: turnEnd,
})
  .dountil(turnWorkflow, async ({ inputData }) => inputData.ended)
  .commit()
