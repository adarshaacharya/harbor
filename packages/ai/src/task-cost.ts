import { currentShopId, getAiSettingsCached, getDb, inShop, recentModelRate } from '@harbor/db'
import { log } from '@harbor/log'
import type { ProcessInputStepArgs, ProcessInputStepResult, Processor } from '@mastra/core/processors'

/**
 * What each owner task has spent so far, by trace: an assistant reply, a background job, a specialist's task or a
 * routine run is one trace. Mastra reports a run's tokens and cost only when the run ends, so a task stuck in a loop
 * would show nothing until it stopped by itself; AiUsageExporter instead hands over each model step as it ends, and
 * it's priced here. Kept in this process: a task's calls are made and seen in the process that runs it. `wrapUp`: the
 * task was told to finish, so the next check over the limit stops it.
 */
const spent = new Map<string, { usd: number; at: number; wrapUp?: boolean }>()
const KEEP_MS = 2 * 60 * 60_000
/** Steps still being priced; the cap waits for them, so the step just taken counts. */
let pricing: Promise<void> = Promise.resolve()

/** A model's past rate per token, for a while, so pricing a step rarely reads the database. */
const pastRates = new Map<string, { rate: number | null; at: number }>()
const RATE_TTL_MS = 10 * 60_000

type StepTokens = { inputTokens?: number; outputTokens?: number }

/**
 * Dollars for one step: at the owner's price for the model when they set one (as on the bill), else at what the model
 * cost per token in the shop's recent calls. A model the shop never used before costs nothing here until its first
 * run is recorded; the monthly limit still counts it.
 */
async function priceStep(provider: string, model: string, use: StepTokens) {
  const input = use.inputTokens ?? 0
  const output = use.outputTokens ?? 0
  const own = (await getAiSettingsCached(getDb())).modelPrices[`${provider}/${model}`]
  if (own) return (input * own.input + output * own.output) / 1e6
  const key = `${currentShopId()}/${provider}/${model}`
  let past = pastRates.get(key)
  if (!past || Date.now() - past.at > RATE_TTL_MS) {
    past = { rate: await recentModelRate(getDb(), provider, model), at: Date.now() }
    pastRates.set(key, past)
  }
  return (input + output) * (past.rate ?? 0)
}

/** Counts a model step that just ended toward its task's spend. */
export function countTaskStep(shopId: string, traceId: string, provider: string, model: string, use: StepTokens) {
  pricing = pricing
    .then(() => inShop(shopId, () => priceStep(provider, model, use)))
    .then((usd) => {
      const now = Date.now()
      const had = spent.get(traceId)
      spent.set(traceId, { ...had, usd: (had?.usd ?? 0) + usd, at: now })
      if (spent.size > 500) for (const [id, t] of spent) if (now - t.at > KEEP_MS) spent.delete(id)
    })
    .catch((err) => log.warn('[task-cost]', err instanceof Error ? err.message : err))
}

const dollars = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`

/**
 * Ends an owner task that has spent the shop's per-task limit. The monthly limit is checked before a task starts; this
 * stops the one that loops for half an hour once it has. At the limit the task gets one last model call without tools,
 * told to stop and say what it did and what's left, so the owner gets a report (a job's card, a routine's run, the
 * chat) rather than silence; a task that still goes on is stopped before its next call. Mastra's TokenCostControl
 * only aborts, and reads Mastra's stored metrics, which arrive when the run ends and miss the owner's prices.
 */
export class TaskCostCap implements Processor {
  readonly id = 'task-cost-cap'
  async processInputStep({
    stepNumber,
    tracingContext,
    requestContext,
    systemMessages,
    abort,
  }: ProcessInputStepArgs): Promise<ProcessInputStepResult | undefined> {
    if (stepNumber === 0 || requestContext?.get('eval')) return
    const traceId = tracingContext?.currentSpan?.traceId
    if (!traceId || !currentShopId()) return
    const { taskLimit } = await getAiSettingsCached(getDb())
    if (!taskLimit) return
    await pricing
    const task = spent.get(traceId)
    if (!task || task.usd < taskLimit) return
    const limit = dollars(taskLimit)
    if (task.wrapUp) {
      abort(`Stopped: this task reached its ${limit} AI limit. You can raise it in Settings → AI usage.`, {
        metadata: { spent: task.usd, limit: taskLimit },
      })
    }
    task.wrapUp = true
    return {
      toolChoice: 'none',
      systemMessages: [
        ...systemMessages,
        {
          role: 'system',
          content: `This task has reached its ${limit} AI limit, so it stops now: no more tools. Write your final answer: what you did, what's left undone, and that it stopped at the ${limit} limit (the owner can raise it in Settings → AI usage).`,
        },
      ],
    }
  }
}
