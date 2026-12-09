import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { aiSettings, aiUsage, clearAiSettingsCache, eq, getDb, inShop, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { Agent } from '@mastra/core/agent'
import { Mastra } from '@mastra/core/mastra'
import { createTool } from '@mastra/core/tools'
import { Observability } from '@mastra/observability'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { TaskCostCap } from '../src/task-cost.ts'
import { AiUsageExporter } from '../src/usage.ts'

/**
 * A task stuck in a loop stops at the shop's per-task limit: against a fake model that never stops calling a tool,
 * priced by an owner price set for this check, in the dev shop (put back afterwards). No real AI is called.
 * Writes what it saw to task-cost.report.json.
 *
 *   pnpm --filter @harbor/ai check:task-cost
 */
const PROVIDER = 'check'
const MODEL = 'looping-model'
// 1,000 input and 100 output tokens a step at $100 and $100 per million: $0.11 a step.
const STEP_USD = 0.11
let calls = 0
/** What the model was offered on each call: whether it could use tools, and if it was told to stop. */
let seen: { tools: boolean; toldToStop: boolean }[] = []

const usage = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 100, text: 100, reasoning: 0 },
}
const model = new MockLanguageModelV3({
  provider: PROVIDER,
  modelId: MODEL,
  doStream: async (options) => {
    calls++
    seen.push({
      tools: options.toolChoice?.type !== 'none',
      toldToStop: JSON.stringify(options.prompt).includes('reached its'),
    })
    const parts = [
      { type: 'stream-start' as const, warnings: [] },
      { type: 'tool-call' as const, toolCallId: `c${calls}`, toolName: 'ping', input: '{}' },
      { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage },
    ]
    return {
      stream: new ReadableStream({
        start(controller) {
          for (const p of parts) controller.enqueue(p)
          controller.close()
        },
      }),
    }
  },
})

const ping = createTool({
  id: 'ping',
  description: 'Ping.',
  inputSchema: z.object({}),
  execute: async () => ({ ok: true }),
})
const agent = new Agent({
  id: 'task-cost-check',
  name: 'Task cost check',
  instructions: 'Keep pinging.',
  model,
  tools: { ping },
  inputProcessors: [new TaskCostCap()],
})
new Mastra({
  agents: { agent },
  observability: new Observability({
    configs: { default: { serviceName: 'task-cost-check', exporters: [new AiUsageExporter()] } },
  }),
})

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

await inShop(shop.id, async () => {
  const [before] = await db.select().from(aiSettings)
  if (!before) throw new Error('No AI settings')
  const set = async (taskLimit: number | null) => {
    await db
      .update(aiSettings)
      .set({ taskLimit, modelPrices: { ...before.modelPrices, [`${PROVIDER}/${MODEL}`]: { input: 100, output: 100 } } })
    clearAiSettingsCache()
  }
  const run = async (maxSteps: number) => {
    calls = 0
    seen = []
    const stream = await agent.stream('Go', { maxSteps })
    const out = await stream.getFullOutput()
    return { calls, seen, tripwire: out.tripwire, finish: out.finishReason }
  }
  try {
    // 1. A $0.30 limit, steps of $0.11: the third passes it, the fourth is a last call without tools to report, and
    // this model ignores that and asks for a tool anyway, so the fifth never happens.
    await set(0.3)
    const capped = await run(20)
    check(
      'a looping task stops once it has spent its limit',
      capped.calls === 4 && Boolean(capped.tripwire),
      `model calls ${capped.calls}, finish ${capped.finish}, tripwire ${JSON.stringify(capped.tripwire)}`,
    )
    const last = capped.seen.at(-1)
    check(
      'its last call has no tools and asks for a final report',
      Boolean(last && !last.tools && last.toldToStop) &&
        capped.seen.slice(0, -1).every((s) => s.tools && !s.toldToStop),
      JSON.stringify(capped.seen),
    )
    check(
      'the owner is told why, with the limit',
      /reached its \$0\.30 AI limit/.test(capped.tripwire?.reason ?? ''),
      capped.tripwire?.reason ?? 'no reason',
    )
    check(
      'it spent its limit plus one closing call at most',
      capped.calls * STEP_USD < 0.3 + 2 * STEP_USD,
      `${(capped.calls * STEP_USD).toFixed(2)}`,
    )

    // 2. Under the limit a task runs as long as it needs.
    await set(5)
    const free = await run(8)
    check('a task under its limit isn’t stopped', free.calls === 8 && !free.tripwire, JSON.stringify(free))

    // 3. No limit: no cap.
    await set(null)
    const none = await run(6)
    check('with no limit set nothing is stopped', none.calls === 6 && !none.tripwire, JSON.stringify(none))

    // 4. Each run is its own task: a new one starts from zero.
    await set(0.3)
    const again = await run(20)
    check('a new task starts from zero', again.calls === 4, `model calls ${again.calls}`)

    // 5. No owner price: a step is priced at what this model cost per token in the shop's recent calls.
    await db.update(aiSettings).set({ taskLimit: 0.3, modelPrices: before.modelPrices })
    clearAiSettingsCache()
    await db.insert(aiUsage).values({
      usageId: randomUUID(),
      shopId: shop.id,
      source: 'assistant',
      agent: 'task-cost-check',
      provider: PROVIDER,
      model: MODEL,
      inputTokens: 10_000,
      outputTokens: 1000,
      costUsd: 1.1,
    })
    const past = await run(20)
    check('without an owner price, past calls of the model price it', past.calls === 4, `model calls ${past.calls}`)
  } finally {
    await db.delete(aiUsage).where(eq(aiUsage.model, MODEL))
    await db.update(aiSettings).set({ taskLimit: before.taskLimit, modelPrices: before.modelPrices })
    clearAiSettingsCache()
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./task-cost.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
