import { randomUUID } from 'node:crypto'
import {
  type MetricEvent,
  type ObservabilityExporter,
  SpanType,
  TokenMetrics,
  type TracingEvent,
  TracingEventType,
} from '@mastra/core/observability'
import { type AiUsageInsert, checkUsageAlerts, currentShopId, getDb, inShop, recordAiUsage } from '@omni/db'
import type { AiUsageSource } from '@omni/shared'
import { priceCall } from './prices.ts'

/** The agent run a trace belongs to: its shop and request context, which say what the AI calls were for. */
type Run = { shopId: string; agent: string; context: Record<string, unknown>; at: number }

/** One model call, put together from its token metrics. */
type Call = {
  usageId: string
  traceId?: string
  at: Date
  entity?: string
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
function attribute(run: Run, call: Call): Omit<AiUsageInsert, 'usageId' | 'provider' | 'model' | 'shopId'> {
  const c = run.context
  const conversationId = uuid(c.conversationId)
  const base = { conversationId, traceId: call.traceId ?? null, createdAt: call.at }
  // Observational Memory's observer and reflector run inside the sales agent's turn but are memory upkeep.
  if (call.entity && /observer|reflector/i.test(call.entity)) {
    return { ...base, source: 'helpers', agent: 'observer' }
  }
  const goal = c.goal as { id?: string } | undefined
  // Jobs and chats done by an agent the owner made count as its own, for its cost and monthly limit.
  const ownAgent = () =>
    typeof c.agentKey === 'string' && c.agentKey !== 'assistant' ? { agent: `agent.${c.agentKey}` } : {}
  const sources: Record<string, () => { source: AiUsageSource; agent?: string } & Partial<AiUsageInsert>> = {
    'sales-agent': () => (goal?.id ? { source: 'follow_up', goalId: uuid(goal.id) } : { source: 'chat' }),
    'shop-assistant': () => ({
      source: 'assistant',
      userId: typeof c.userId === 'string' ? c.userId : null,
      ...ownAgent(),
    }),
    'routine-agent': () => ({ source: 'routine', routineId: uuid(c.routineId), ...ownAgent() }),
    copilot: () => ({ source: 'helpers', agent: `copilot.${typeof c.task === 'string' ? c.task : 'other'}` }),
    'sales-draft': () => ({ source: 'helpers', agent: c.comment ? 'comment-reply' : 'sales-draft' }),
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
  name = 'omni-ai-usage'
  private runs = new Map<string, Run>()
  private calls = new Map<string, Call>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private flushing: Promise<void> = Promise.resolve()

  async exportTracingEvent(event: TracingEvent) {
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

  async onMetricEvent({ metric }: MetricEvent) {
    // One model call's metrics share a usage id when Mastra sets one, and always its model-generation span.
    const usageId = metric.usageId ?? metric.spanId
    if (!usageId || !TRACKED.has(metric.name)) return
    const call = this.calls.get(usageId) ?? {
      usageId,
      traceId: metric.traceId,
      at: new Date(metric.timestamp),
      entity: metric.correlationContext?.entityName,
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
      if (typeof estimate === 'number') call.cost = (call.cost ?? 0) + estimate
    }
    call.provider ??= metric.costContext?.provider
    call.model ??= metric.costContext?.model
    this.calls.set(usageId, call)
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, FLUSH_MS)
  }

  async flush() {
    this.flushing = this.flushing.then(() => this.write()).catch((err) => console.error('[ai-usage]', err))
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
    console.error('[ai-usage]', err instanceof Error ? err.message : err)
  }
}
