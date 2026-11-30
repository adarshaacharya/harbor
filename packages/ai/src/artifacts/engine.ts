import { createHash } from 'node:crypto'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import {
  artifactRuns,
  artifacts,
  cancelOrder,
  currentShopId,
  eq,
  getDb,
  getPermissions,
  inShop,
  logAiActivity,
  OrderError,
  orderAccess,
  requestApproval,
  toArtifactCard,
} from '@omni/db'
import {
  type ARTIFACT_INPUTS,
  type ArtifactCard,
  type ArtifactCardStep,
  type ArtifactDefinition,
  type ArtifactStep,
  artifactProblems,
  type CourierStage,
  formatMoney,
  stepKind,
} from '@omni/shared'
import { z } from 'zod'
import { getMastra } from '../index.ts'
import { acceptReturn, askOwnerAboutReturn, ReturnProblem, returnableOrder, startReturn } from '../returns.ts'
import { addLabel, handOver } from '../tools.ts'

/**
 * The artifact engine. An artifact's JSON becomes a Mastra dynamic workflow (a definition as data, no code): one step
 * per block, each run by the same registered tool, which pauses on steps the customer answers (Mastra's suspend and
 * resume) and keeps the card in `artifact_runs`. No AI runs between taps; every action goes through the app's own
 * code and its checks.
 */

type Run = typeof artifactRuns.$inferSelect

/** The registered tool every step of every artifact runs. */
export const ARTIFACT_STEP_TOOL = 'artifact-step'

export class ArtifactProblem extends Error {}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Whether a step (or a choice) applies, from the answers so far. */
function applies(when: Record<string, string | string[]> | undefined, answers: Record<string, string>) {
  return Object.entries(when ?? {}).every(([ref, value]) => [value].flat().includes(answers[ref] ?? ''))
}

const inputOk: Record<(typeof ARTIFACT_INPUTS)[number], z.ZodType<string>> = {
  text: z.string().trim().min(1).max(500),
  number: z
    .string()
    .trim()
    .regex(/^\d+([.,]\d+)?$/, 'A number'),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s-]{7,20}$/, 'A phone number'),
  email: z.email(),
  date: z.iso.date(),
}

const loadRun = async (runId: string) => {
  const [run] = await getDb().select().from(artifactRuns).where(eq(artifactRuns.id, runId))
  if (!run) throw new ArtifactProblem('This artifact run is gone')
  return run
}

/** Puts a step on the run's card: replaces it if it's there, else adds it. */
async function setCardStep(run: Run, step: ArtifactCardStep, answers = run.answers) {
  const steps = [...run.steps.filter((s) => s.id !== step.id), step]
  await getDb().update(artifactRuns).set({ steps, answers }).where(eq(artifactRuns.id, run.id))
  return { ...run, steps, answers }
}

/** The order a run works on, as returns sees it (its items still returnable, when it was sent). */
async function orderOf(run: Run) {
  if (!run.orderNumber || !run.conversationId || !run.contactId) throw new ArtifactProblem('It needs an order')
  const order = await returnableOrder(
    getDb(),
    { conversationId: run.conversationId, contactId: run.contactId },
    run.orderNumber,
  )
  if ('problem' in order) throw new ArtifactProblem(order.problem)
  return order
}

/** The choices an ask step offers now: its own (those whose `when` fits), or the order's items still returnable. */
async function choicesOf(run: Run, step: Extract<ArtifactStep, { ask: string }>) {
  if (step.choices !== 'order_items')
    return step.choices.filter((c) => applies(c.when, run.answers)).map((c) => ({ id: c.id, label: c.label }))
  const order = await orderOf(run)
  return order.lines
    .filter((l) => l.returnable > 0)
    .map((l) => ({
      id: l.key,
      label: truncate([l.name, l.variant === 'Default' ? '' : l.variant].filter(Boolean).join(' · '), 24),
      detail: formatMoney(l.unitPrice, order.currency),
    }))
}

/**
 * One step of a run. Steps the customer answers return `{ wait }` until `answer` comes (a tap or what they typed),
 * which is checked against the card: a tap that isn't on it is refused. Checks and actions run straight away.
 */
async function runStep(runId: string, stepId: string, answer?: string): Promise<{ wait?: ArtifactCardStep }> {
  let run = await loadRun(runId)
  if (run.status !== 'open') throw new ArtifactProblem('This artifact is finished')
  const step = run.definition.steps.find((s) => s.id === stepId)
  if (!step) throw new ArtifactProblem(`No step “${stepId}”`)
  if (!applies(step.when, run.answers)) return {}
  const kind = stepKind(step)

  if ('ask' in step) {
    const choices = await choicesOf(run, step)
    if (!choices.length) throw new ArtifactProblem('Nothing to choose from')
    const picked = answer === undefined ? undefined : choices.find((c) => c.id === answer)
    if (answer !== undefined && !picked) throw new ArtifactProblem('That choice isn’t on the card')
    if (!picked) {
      const wait: ArtifactCardStep = { id: step.id, kind, text: step.ask, choices, done: false }
      await setCardStep(run, wait)
      return { wait }
    }
    await setCardStep(
      run,
      { id: step.id, kind, text: step.ask, choices, answer: picked.label, done: true },
      { ...run.answers, [step.id]: picked.id },
    )
    return {}
  }

  if ('input' in step) {
    const wait: ArtifactCardStep = { id: step.id, kind, text: step.input, input: step.kind, done: false }
    if (answer === undefined) {
      await setCardStep(run, wait)
      return { wait }
    }
    const ok = inputOk[step.kind].safeParse(answer)
    if (!ok.success) throw new ArtifactProblem(ok.error.issues[0]?.message ?? 'Check what you typed')
    await setCardStep(run, { ...wait, answer: ok.data, done: true }, { ...run.answers, [step.id]: ok.data })
    return {}
  }

  if ('policy_check' in step) {
    const order = await orderOf(run)
    const days = order.daysSinceShipped
    const rule = step.policy_check
    const pass = 'sent_within_days' in rule ? days !== null && days <= rule.sent_within_days : days === null
    const ago =
      days === null ? 'Not sent yet' : days === 0 ? 'Sent today' : `Sent ${days} ${days === 1 ? 'day' : 'days'} ago`
    const text =
      'sent_within_days' in rule && days !== null
        ? `${ago} · ${pass ? 'inside' : 'outside'} the ${rule.sent_within_days}-day window`
        : ago
    await setCardStep(
      run,
      { id: step.id, kind, text, ok: pass, done: true },
      { ...run.answers, [step.id]: pass ? 'pass' : 'fail' },
    )
    return {}
  }

  if ('show' in step) {
    await setCardStep(run, { id: step.id, kind, text: step.show, done: true })
    return {}
  }

  if ('order_status' in step) {
    const { text, link } = await orderStatusLine(run)
    await setCardStep(run, { id: step.id, kind, text, ...(link ? { link } : {}), done: true })
    return {}
  }

  // An action, through the app's own code.
  run = await loadRun(runId)
  const outcome = await act(run, step)
  await setCardStep(run, { id: step.id, kind, text: outcome.text, ok: outcome.ok, done: true })
  return {}
}

/** Runs a `do` step and says what happened, in the customer's words. Owner previews book nothing. */
async function act(run: Run, step: Extract<ArtifactStep, { do: string }>): Promise<{ text: string; ok: boolean }> {
  const db = getDb()
  const conversationId = run.conversationId
  if (step.do === 'add_label') {
    if (!run.test && conversationId && step.label) await addLabel(conversationId, step.label)
    return { text: 'Noted', ok: true }
  }
  if (step.do === 'cancel_order') return cancelFromArtifact(run, step.reason)
  if (step.do === 'handover') {
    if (!run.test && conversationId)
      await handOver(db, conversationId, 'ai-chose', step.note ?? `From the “${run.definition.title}” artifact`)
    return { text: 'A teammate will take it from here', ok: true }
  }
  // start_return: what they picked, the reason, what they want, and whether the window check passed.
  const definition = run.definition
  const wantsStep = definition.steps.find((s) => s.id === step.wants)
  const wantChoice =
    wantsStep && 'choices' in wantsStep && Array.isArray(wantsStep.choices)
      ? wantsStep.choices.find((c) => c.id === run.answers[step.wants ?? ''])
      : undefined
  const reasonStep = run.steps.find((s) => s.id === step.reason)
  const item = run.answers[step.items ?? '']
  if (!wantChoice?.wants || !item || !reasonStep?.answer)
    throw new ArtifactProblem('The item, the reason and what they want must be answered first')
  const fitsRules = step.window ? run.answers[step.window] === 'pass' : true
  const verb =
    wantChoice.wants === 'exchange' ? 'Exchange' : wantChoice.wants === 'replace' ? 'Replacement' : 'Money back'
  if (run.test) {
    // A preview books nothing, but says what a real run would: the same checks a booking makes first.
    const order = await orderOf(run)
    if (order.daysSinceShipped === null) return { text: 'Can’t book: this order hasn’t been sent yet', ok: false }
    if (!order.lines.some((l) => l.key === item && l.returnable > 0))
      return { text: 'Can’t book: that item can’t be returned any more', ok: false }
    return { text: `${verb} would be booked (a preview: nothing is booked)`, ok: true }
  }
  if (!run.conversationId || !run.contactId || !run.orderNumber)
    throw new ArtifactProblem('It needs a chat and an order')
  let started: Awaited<ReturnType<typeof startReturn>>
  try {
    started = await startReturn(
      db,
      { conversationId: run.conversationId, contactId: run.contactId },
      {
        orderNumber: run.orderNumber,
        items: [{ key: item, quantity: 1 }],
        reason: reasonStep.answer,
        wants: wantChoice.wants,
        ...(wantChoice.wants === 'exchange' ? { exchangeFor: wantChoice.label } : {}),
        fitsRules,
        judgment: `Booked through the “${definition.title}” artifact, v${run.version}`,
      },
    )
  } catch (err) {
    if (err instanceof ReturnProblem) return { text: err.message, ok: false }
    throw err
  }
  const { row, trust } = started
  await db.update(artifactRuns).set({ returnId: row.id }).where(eq(artifactRuns.id, run.id))
  // The owner approved this artifact, so its steps are the shop's rules: accepted when the shop lets the AI decide
  // returns, the check passed and the order is really theirs. Money back always goes to the owner.
  const permissions = await getPermissions(db)
  if (permissions.returns === 'auto' && trust !== 'claimed' && fitsRules && wantChoice.wants !== 'refund') {
    await acceptReturn(db, null, row.id, { name: `${definition.title} artifact` })
    return { text: `${verb} accepted`, ok: true }
  }
  await askOwnerAboutReturn(db, row, `${definition.title} artifact, v${run.version}`)
  return { text: 'Sent to the team; they’ll reply soon', ok: true }
}

/** The order a run is about, as this chat may see it (orderAccess), or a plain reason it can't. */
async function chatOrderOf(run: Run) {
  if (!run.orderNumber || !run.conversationId || !run.contactId) throw new ArtifactProblem('It needs an order')
  const access = await orderAccess(getDb(), {
    conversationId: run.conversationId,
    contactId: run.contactId,
    orderNumber: run.orderNumber,
  })
  if (!access) throw new ArtifactProblem(`Order #${run.orderNumber} isn’t one of this customer’s orders`)
  return access
}

const STAGE_TEXT: Record<CourierStage, string> = {
  booked: 'Booked with the courier, waiting for pickup',
  moving: 'On the way',
  out_for_delivery: 'Out for delivery today',
  attempt_failed: 'The courier couldn’t deliver it and will try again',
  delivered: 'Delivered',
  returned: 'Came back to the shop',
  cancelled: 'The delivery was cancelled',
}

/** Where the order stands, in the customer's words, from the order and its courier's last status. */
async function orderStatusLine(run: Run): Promise<{ text: string; link?: string }> {
  const { order } = await chatOrderOf(run)
  const day = (d: Date) => d.toLocaleDateString('en', { day: 'numeric', month: 'short' })
  const via = order.courier ? ` with ${order.courier}` : ''
  const text =
    order.status === 'cancelled'
      ? `Order #${order.number} was cancelled`
      : order.deliveredAt
        ? `Delivered ${day(order.deliveredAt)}`
        : order.courierStage
          ? `${STAGE_TEXT[order.courierStage]}${order.courierStage === 'moving' || order.courierStage === 'booked' ? via : ''}`
          : order.status === 'fulfilled'
            ? `Sent${order.fulfilledAt ? ` ${day(order.fulfilledAt)}` : ''}${via}`
            : order.status === 'confirmed'
              ? 'Confirmed, getting ready to send'
              : 'Received, waiting to be confirmed'
  return { text, ...(order.trackingUrl ? { link: order.trackingUrl } : {}) }
}

/**
 * Cancels the order from the artifact: the customer tapped to confirm, so no second guess about whether they meant
 * it. The rest is the cancel-order tool's rules: a sent order can't be cancelled here; a paid one (its money back is
 * the owner's), one only opened with its number and phone, or a shop that hasn't let the AI change orders goes to
 * the team.
 */
async function cancelFromArtifact(run: Run, reasonStep?: string): Promise<{ text: string; ok: boolean }> {
  const db = getDb()
  const { order, trust } = await chatOrderOf(run)
  if (order.status === 'cancelled') return { text: 'It’s already cancelled', ok: true }
  if (order.status === 'fulfilled') return { text: 'It’s already sent, so it can’t be cancelled here', ok: false }
  const reason = run.steps.find((s) => s.id === reasonStep)?.answer ?? `From the “${run.definition.title}” artifact`
  if (run.test) return { text: 'Would be cancelled (a preview: nothing changes)', ok: true }
  if (!run.conversationId) throw new ArtifactProblem('It needs a chat')
  const paid = order.amountPaid > 0
  if ((await getPermissions(db)).orderChanges !== 'auto' || paid || trust === 'claimed') {
    await requestApproval(db, {
      kind: 'order_change',
      conversationId: run.conversationId,
      summary: `Cancel order #${order.number} (${formatMoney(order.total, order.currency)}${paid ? `, ${formatMoney(order.amountPaid, order.currency)} paid` : ''}) · ${reason} · ${run.definition.title} artifact`,
      payload: { orderId: order.id, action: 'cancel', reason },
    })
    return { text: 'Sent to the team; they’ll cancel it shortly', ok: true }
  }
  try {
    await cancelOrder(db, order.id, { ai: true, name: `${run.definition.title} artifact` }, reason)
  } catch (err) {
    if (err instanceof OrderError) return { text: `${err.message}; a teammate will check`, ok: false }
    throw err
  }
  await logAiActivity(db, {
    conversationId: run.conversationId,
    kind: 'order_changed',
    summary: `Cancelled order #${order.number}: ${reason}`,
  })
  return { text: 'Cancelled', ok: true }
}

/** The tool every artifact step runs, registered on Mastra: it pauses on steps the customer answers. */
export const artifactStepTool = createTool({
  id: ARTIFACT_STEP_TOOL,
  description: 'Runs one step of an artifact (a building block of a tap-through job in a chat).',
  inputSchema: z.object({ runId: z.string(), step: z.string() }),
  outputSchema: z.object({ step: z.string() }),
  suspendSchema: z.object({ step: z.string() }),
  resumeSchema: z.object({ answer: z.string() }),
  execute: async ({ runId, step }, context) => {
    const ctx = context as {
      requestContext?: { get(key: string): unknown }
      workflow?: { suspend?: (p: unknown) => Promise<unknown>; resumeData?: { answer?: string } }
      suspend?: (p: unknown) => Promise<unknown>
      resumeData?: { answer?: string }
    }
    const shopId = (ctx.requestContext?.get('shopId') as string | undefined) ?? currentShopId()
    if (!shopId) throw new Error('No shop for this artifact step')
    const answer = ctx.workflow?.resumeData?.answer ?? ctx.resumeData?.answer
    const { wait } = await inShop(shopId, () => runStep(runId, step, answer))
    if (wait) {
      const suspend = ctx.workflow?.suspend ?? ctx.suspend
      if (!suspend) throw new Error('Artifact steps run inside a workflow')
      return (await suspend({ step })) as { step: string }
    }
    return { step }
  },
})

/** The workflow id of a definition: the same steps always get the same id, so it's registered once per version. */
const workflowIdOf = (artifactId: string, def: ArtifactDefinition) =>
  `artifact_${artifactId}_${createHash('sha256')
    .update(JSON.stringify(def.steps.map((s) => s.id)))
    .digest('hex')
    .slice(0, 12)}`

/**
 * An artifact as a Mastra dynamic workflow: per step, the run and the step's id handed to the step tool. Only step
 * ids go into Mastra's storage (which has no shop walls); the definition and answers stay in our tables.
 */
export function compileArtifact(artifactId: string, def: ArtifactDefinition) {
  return {
    id: workflowIdOf(artifactId, def),
    description: `Artifact ${def.artifact}`,
    inputSchema: { type: 'object', properties: { runId: { type: 'string' } }, required: ['runId'] },
    outputSchema: { type: 'object', properties: {} },
    graph: def.steps.flatMap((s) => [
      {
        type: 'mapping' as const,
        id: `in_${s.id}`,
        mapConfig: { runId: { initData: true, path: 'runId' }, step: { value: s.id } },
      },
      { type: 'tool' as const, id: s.id, toolId: ARTIFACT_STEP_TOOL },
    ]),
  }
}

/**
 * The workflow of a definition, registered (again after a restart) before a run starts or resumes. Wrapped in an
 * object: a Mastra workflow has its own `then`, so an async function can't return it bare.
 */
async function workflowFor(artifactId: string, def: ArtifactDefinition) {
  const compiled = compileArtifact(artifactId, def)
  const mastra = getMastra()
  try {
    return { workflow: mastra.getWorkflow(compiled.id) }
  } catch {
    await mastra.addDynamicWorkflow(compiled as Parameters<typeof mastra.addDynamicWorkflow>[0])
    return { workflow: mastra.getWorkflow(compiled.id) }
  }
}

const contextFor = () => {
  const shopId = currentShopId()
  if (!shopId) throw new Error('Artifacts run inside a shop')
  const rc = new RequestContext()
  rc.set('shopId', shopId)
  return rc
}

/** The run's card as the chat shows it. */
export async function artifactCard(runId: string): Promise<ArtifactCard> {
  return toArtifactCard(await loadRun(runId))
}

/** After the workflow ran or paused: a finished run is marked done. */
async function settle(runId: string, result: { status: string; error?: unknown }) {
  if (result.status === 'success')
    await getDb().update(artifactRuns).set({ status: 'done', endedAt: new Date() }).where(eq(artifactRuns.id, runId))
  if (result.status === 'failed') {
    // A step's error comes back as an Error or, after storage, as a plain object with its message.
    const e = result.error
    const message =
      e instanceof Error
        ? e.message
        : typeof e === 'object' && e && 'message' in e
          ? String(e.message)
          : String(e ?? '')
    throw new ArtifactProblem(message || 'The artifact stopped')
  }
  return artifactCard(runId)
}

/**
 * Starts an artifact for a chat (and the order it's about, when it works on one), or as the owner's preview (`test`:
 * nothing is booked). Runs until the first step that waits for the customer, and returns the card.
 */
export async function startArtifact(input: {
  artifactId: string
  /** The approved definition, or a draft for a preview. */
  definition?: ArtifactDefinition
  conversationId?: string
  contactId?: string
  orderNumber?: number
  test?: boolean
}) {
  const db = getDb()
  const [artifact] = await db.select().from(artifacts).where(eq(artifacts.id, input.artifactId))
  if (!artifact) throw new ArtifactProblem('Artifact not found')
  const definition = input.definition ?? artifact.definition
  if (!definition) throw new ArtifactProblem('Approve it first')
  const problems = artifactProblems(definition)
  if (problems.length) throw new ArtifactProblem(problems[0]?.problem ?? 'It can’t run')
  const [run] = await db
    .insert(artifactRuns)
    .values({
      artifactId: artifact.id,
      version: input.definition ? artifact.version + 1 : artifact.version,
      definition,
      conversationId: input.conversationId ?? null,
      contactId: input.contactId ?? null,
      orderNumber: input.orderNumber ?? null,
      test: input.test ?? false,
    })
    .returning()
  if (!run) throw new Error('artifact run insert failed')
  const { workflow } = await workflowFor(artifact.id, definition)
  const wfRun = await workflow.createRun()
  await db.update(artifactRuns).set({ workflowRunId: wfRun.runId }).where(eq(artifactRuns.id, run.id))
  const result = await wfRun.start({ inputData: { runId: run.id }, requestContext: contextFor() })
  return settle(run.id, result)
}

/** The customer's answer to the step waiting on the card (a tap's choice id, or what they typed). */
export async function answerArtifact(runId: string, answer: string) {
  const run = await loadRun(runId)
  if (run.status !== 'open') throw new ArtifactProblem('This artifact is finished')
  const waiting = run.steps.find((s) => !s.done)
  if (!waiting || !run.workflowRunId) throw new ArtifactProblem('Nothing is waiting for an answer')
  // The step checks the answer before the workflow moves on, so a wrong tap leaves the card as it was.
  const step = run.definition.steps.find((s) => s.id === waiting.id)
  if (step && 'ask' in step && !waiting.choices?.some((c) => c.id === answer))
    throw new ArtifactProblem('That choice isn’t on the card')
  if (step && 'input' in step) {
    const ok = inputOk[step.kind].safeParse(answer)
    if (!ok.success) throw new ArtifactProblem(ok.error.issues[0]?.message ?? 'Check what you typed')
  }
  const { workflow } = await workflowFor(run.artifactId, run.definition)
  const wfRun = await workflow.createRun({ runId: run.workflowRunId })
  const result = await wfRun.resume({ step: waiting.id, resumeData: { answer }, requestContext: contextFor() })
  return settle(runId, result)
}

/** The customer left it (typed something else, or the team closed it): it stops where it is. */
export async function leaveArtifact(runId: string) {
  await getDb().update(artifactRuns).set({ status: 'left', endedAt: new Date() }).where(eq(artifactRuns.id, runId))
  return artifactCard(runId)
}
