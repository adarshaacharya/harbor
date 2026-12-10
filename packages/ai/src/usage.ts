import { randomUUID } from 'node:crypto'
import { type AiUsageInsert, checkUsageAlerts, currentShopId, getDb, inShop, recordAiUsage } from '@harbor/db'
import { log } from '@harbor/log'
import type { AiUsageSource } from '@harbor/shared'
import {
  type MetricEvent,
  type ObservabilityExporter,
  SpanType,
  TokenMetrics,
  type TracingEvent,
  TracingEventType,
} from '@mastra/core/observability'
import { JOB_AGENT_ID } from './agents/shop-job.ts'
import { specialistKeyOf } from './agents/specialists.ts'
import { priceCall } from './prices.ts'
import { countTaskStep } from './task-cost.ts'

/** The agent run a trace belongs to: its shop and request context, which say what the AI calls were for. */
type Run = { shopId: string; agent: string; context: Record<string, unknown>; at: number }

/** Token counts a model call's steps reported, added up per model-generation span. */
type Steps = {
  traceId: string
  at: Date
  provider?: string
  model?: string
  input: number
  cached: number
  output: number
}
type StepUsage = { inputTokens?: number; outputTokens?: number; inputDetails?: { cacheRead?: number } }

/** One model call, put together from its token metrics. */
type Call = {
  usageId: string
  traceId?: string
  at: Date
  /** Its model-generation span, which names the model properly. */
  spanId?: string
  entity?: string
  /** The agent that made the call (Mastra's entity id). */
  entityId?: string
  provider?: string
  model?: string
  input: number
  cached: number
  output: number
  cost: number | null
}

const TRACKED = new Set<string>([TokenMetrics.TOTAL_INPUT, TokenMetrics.TOTAL_OUTPUT, TokenMetrics.INPUT_CACHE_READ])
const FLUSH_MS = 1500
/** How long a trace's run is kept for metrics that arrive late. */
const RUN_TTL_MS = 60 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null)

/** What a call was for, from the agent that made it and its request context. */
export function attribute(run: Run, call: Call): Omit<AiUsageInsert, 'usageId' | 'provider' | 'model' | 'shopId'> {
  const c = run.context
  const conversationId = uuid(c.conversationId)
  const base = { conversationId, traceId: call.traceId ?? null, createdAt: call.at }
  const goal = c.goal as { id?: string } | undefined
  // Jobs and chats done by an agent the owner made count as its own, for its cost and monthly limit.
  const ownAgent = () =>
    typeof c.agentKey === 'string' && c.agentKey !== 'assistant' && c.agentKey !== 'sales'
      ? { agent: `agent.${c.agentKey}` }
      : {}
  // Observational Memory's observer and reflector are memory upkeep: in an owner's chat they count as that chat's
  // (the teammate's and the agent's), in customer chats as helpers.
  if (call.entity && /observer|reflector/i.test(call.entity)) {
    if (run.agent === 'shop-assistant') {
      return {
        ...base,
        source: 'assistant',
        userId: typeof c.userId === 'string' ? c.userId : null,
        agent: 'observer',
        ...ownAgent(),
      }
    }
    return { ...base, source: 'helpers', agent: 'observer' }
  }
  // A background job's calls run inside the chat that handed it off: a category of their own, still the teammate's
  // (and an owner-made agent's, for its limit, when the chat was with one).
  if (call.entityId === JOB_AGENT_ID) {
    return {
      ...base,
      source: 'job',
      userId: typeof c.userId === 'string' ? c.userId : null,
      agent: 'background-job',
      ...ownAgent(),
    }
  }
  // A task handed to a specialist (Marketing, Stock…) is the teammate's chat with the operations agent, and that
  // agent's own cost and monthly limit.
  const specialist = specialistKeyOf(call.entityId)
  if (specialist) {
    return {
      ...base,
      source: 'assistant',
      userId: typeof c.userId === 'string' ? c.userId : null,
      agent: `agent.${specialist}`,
    }
  }
  const sources: Record<string, () => { source: AiUsageSource; agent?: string } & Partial<AiUsageInsert>> = {
    // A customer agent the owner made speaks through the sales agent: its replies are its own cost.
    'sales-agent': () => ({
      ...(goal?.id ? { source: 'follow_up' as const, goalId: uuid(goal.id) } : { source: 'chat' as const }),
      ...ownAgent(),
    }),
    'shop-assistant': () => ({
      source: 'assistant',
      userId: typeof c.userId === 'string' ? c.userId : null,
      ...ownAgent(),
    }),
    'routine-agent': () => ({ source: 'routine', routineId: uuid(c.routineId), ...ownAgent() }),
    // Practice chats are the owner's test chats: their own channel on the costs page.
    copilot: () => ({
      source: 'helpers',
      agent: `copilot.${typeof c.task === 'string' ? c.task : 'other'}`,
      ...(typeof c.task === 'string' && c.task.startsWith('practice') ? { channel: 'test' as const } : {}),
    }),
    // Drafts for a real chat take its channel when recorded; test replies and the playground carry the test chat.
    'sales-draft': () => ({
      source: 'helpers',
      agent: c.comment ? 'comment-reply' : 'sales-draft',
      ...(c.chat ? { channel: 'test' as const } : {}),
    }),
    trends: () => ({ source: 'trends' }),
    'trends-searcher': () => ({ source: 'trends' }),
  }
  const { agent, ...rest } = sources[run.agent]?.() ?? { source: 'helpers' as const }
  return { ...base, ...rest, agent: agent ?? run.agent }
}

/**
 * Records what every agent's model calls cost. Mastra estimates each call's cost from its bundled price list and
 * emits it with the call's token counts as usage metrics; this exporter keeps one ai_usage row per call,
 * tagged with what it was for, then checks the shop's monthly limit alerts.
 */
export class AiUsageExporter implements ObservabilityExporter {
  name = 'harbor-ai-usage'
  private runs = new Map<string, Run>()
  private calls = new Map<string, Call>()
  private steps = new Map<string, Steps>()
  /** Model names by generation span, for cost metrics that arrive after their span ended. */
  private names = new Map<string, { model: string; at: number }>()
  /** Dollars per input and output token Mastra last charged each provider/model, for calls it didn't price. */
  private rates = new Map<string, { input?: number; output?: number }>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private flushing: Promise<void> = Promise.resolve()

  async exportTracingEvent(event: TracingEvent) {
    if (event.type === TracingEventType.SPAN_ENDED) return this.spanEnded(event.exportedSpan)
    if (event.type !== TracingEventType.SPAN_STARTED) return
    const span = event.exportedSpan
    // The first agent run in a trace is the one the work was started for.
    if (span.type !== SpanType.AGENT_RUN || this.runs.has(span.traceId)) return
    // Spans start inside the request or job, so the shop it runs in is still known here. Eval runs aren't spend.
    const shopId = currentShopId()
    if (!shopId || span.requestContext?.eval) return
    this.runs.set(span.traceId, {
      shopId,
      agent: span.entityId ?? span.name,
      context: span.requestContext ?? {},
      at: Date.now(),
    })
  }

  /**
   * A durable run that pauses for the owner's OK (an approval card) ends its model-generation span without usage,
   * so Mastra emits no token metrics for it (Mastra 1.82). Its steps still report their tokens: those are added up
   * here and recorded when the generation ends without usage of its own, priced at the rate Mastra last charged for
   * that model (an estimate; null until one normal call of that model has been priced since the process started).
   */
  private spanEnded(span: {
    id: string
    traceId: string
    type: SpanType
    parentSpanId?: string
    startTime: Date
    entityId?: string
    entityName?: string
    attributes?: unknown
  }) {
    const attributes = (span.attributes ?? {}) as { usage?: StepUsage; provider?: string; model?: string }
    if (span.type === SpanType.MODEL_STEP && span.parentSpanId && attributes.usage) {
      const steps = this.steps.get(span.parentSpanId) ?? {
        traceId: span.traceId,
        at: span.startTime,
        input: 0,
        cached: 0,
        output: 0,
      }
      steps.input += attributes.usage.inputTokens ?? 0
      steps.cached += attributes.usage.inputDetails?.cacheRead ?? 0
      steps.output += attributes.usage.outputTokens ?? 0
      steps.provider ??= attributes.provider
      steps.model ??= attributes.model
      this.steps.set(span.parentSpanId, steps)
      // A run's usage is recorded when its generation ends, after every step: its task's cap counts each step now.
      const run = this.runs.get(span.traceId)
      if (run && steps.provider && steps.model)
        countTaskStep(run.shopId, span.traceId, steps.provider, steps.model, attributes.usage)
      return
    }
    if (span.type !== SpanType.MODEL_GENERATION) return
    // The model's own name ("deepseek/deepseek-v4.1-flash"): a cost metric carries its price-list key
    // ("deepseek-deepseek-v4-1-flash"), which would list one model twice.
    if (attributes.model) {
      this.names.set(span.id, { model: attributes.model, at: Date.now() })
      for (const call of this.calls.values()) if (call.spanId === span.id) call.model = attributes.model
    }
    const steps = this.steps.get(span.id)
    this.steps.delete(span.id)
    // A generation with its own usage is recorded from Mastra's metrics (onMetricEvent).
    if (!steps || attributes.usage) return
    const rate = this.rates.get(`${steps.provider}/${steps.model}`)
    this.calls.set(span.id, {
      usageId: span.id,
      traceId: steps.traceId,
      at: steps.at,
      entity: span.entityName,
      entityId: span.entityId,
      provider: steps.provider,
      model: steps.model,
      input: steps.input,
      cached: steps.cached,
      output: steps.output,
      cost: rate ? steps.input * (rate.input ?? 0) + steps.output * (rate.output ?? 0) : null,
    })
    this.scheduleFlush()
  }

  private scheduleFlush() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, FLUSH_MS)
  }

  async onMetricEvent({ metric }: MetricEvent) {
    // One model call's metrics share a usage id when Mastra sets one, and always its model-generation span.
    const usageId = metric.usageId ?? metric.spanId
    if (!usageId || !TRACKED.has(metric.name)) return
    const call = this.calls.get(usageId) ?? {
      usageId,
      traceId: metric.traceId,
      at: new Date(metric.timestamp),
      entity: metric.correlationContext?.entityName,
      entityId: metric.correlationContext?.entityId,
      input: 0,
      cached: 0,
      output: 0,
      cost: null,
    }
    if (metric.name === TokenMetrics.INPUT_CACHE_READ) call.cached = metric.value
    else {
      if (metric.name === TokenMetrics.TOTAL_INPUT) call.input = metric.value
      else call.output = metric.value
      // The totals carry the cost of all their input or output tokens; the detail metrics only split it up.
      const estimate = metric.costContext?.estimatedCost
      if (typeof estimate === 'number') {
        call.cost = (call.cost ?? 0) + estimate
        const key = `${metric.costContext?.provider}/${metric.costContext?.model}`
        if (metric.value > 0)
          this.rates.set(key, {
            ...this.rates.get(key),
            [metric.name === TokenMetrics.TOTAL_INPUT ? 'input' : 'output']: estimate / metric.value,
          })
      }
    }
    call.spanId ??= metric.spanId
    call.provider ??= metric.costContext?.provider
    call.model ??= (metric.spanId && this.names.get(metric.spanId)?.model) || metric.costContext?.model
    this.calls.set(usageId, call)
    this.scheduleFlush()
  }

  async flush() {
    this.flushing = this.flushing.then(() => this.write()).catch((err) => log.error('[ai-usage]', err))
    await this.flushing
  }

  private async write() {
    const calls = [...this.calls.values()]
    this.calls.clear()
    const byShop = new Map<string, AiUsageInsert[]>()
    for (const call of calls) {
      const run = call.traceId ? this.runs.get(call.traceId) : undefined
      if (!run || !call.provider || !call.model) continue
      const rows = byShop.get(run.shopId) ?? []
      rows.push({
        ...attribute(run, call),
        usageId: call.usageId,
        shopId: run.shopId,
        provider: call.provider,
        model: call.model,
        inputTokens: call.input,
        cachedTokens: call.cached,
        outputTokens: call.output,
        costUsd: call.cost,
      })
      byShop.set(run.shopId, rows)
    }
    const db = getDb()
    for (const [shopId, rows] of byShop) {
      await inShop(shopId, async () => {
        try {
          await recordAiUsage(db, rows)
        } catch {
          // A link to something deleted meanwhile: keep the spend, drop the links.
          await recordAiUsage(
            db,
            rows.map((r) => ({ ...r, conversationId: null, routineId: null, goalId: null, userId: null })),
          )
        }
        await checkUsageAlerts(db)
      })
    }
    const stale = Date.now() - RUN_TTL_MS
    for (const [traceId, run] of this.runs) if (run.at < stale) this.runs.delete(traceId)
    for (const [id, steps] of this.steps) if (steps.at.getTime() < stale) this.steps.delete(id)
    for (const [id, name] of this.names) if (name.at < stale) this.names.delete(id)
  }

  async shutdown() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    await this.flush()
  }
}

/** A call made outside an agent: an embedding or a speech-to-text request. */
export type DirectCall = {
  source: AiUsageSource
  agent: string
  provider: string
  model: string
  inputTokens?: number
  outputTokens?: number
  audioSeconds?: number
  conversationId?: string | null
}

/**
 * Records an AI call that no agent made, priced from its own price list, then checks the limit alerts. Runs in
 * the shop the work runs in; never throws, so a failed record doesn't fail the work.
 */
export async function recordDirectCall(call: DirectCall) {
  const shopId = currentShopId()
  if (!shopId) return
  const db = getDb()
  try {
    await recordAiUsage(db, [
      {
        usageId: randomUUID(),
        shopId,
        source: call.source,
        agent: call.agent,
        provider: call.provider,
        model: call.model,
        inputTokens: Math.round(call.inputTokens ?? 0),
        outputTokens: Math.round(call.outputTokens ?? 0),
        audioSeconds: call.audioSeconds ?? 0,
        costUsd: priceCall(call.provider, call.model, call),
        conversationId: uuid(call.conversationId),
      },
    ])
    await checkUsageAlerts(db)
  } catch (err) {
    log.error('[ai-usage]', err instanceof Error ? err.message : err)
  }
}
