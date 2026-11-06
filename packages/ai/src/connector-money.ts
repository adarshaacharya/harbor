import { RequestContext } from '@mastra/core/request-context'
import { getAiSettingsCached, getDb } from '@omni/db'
import { z } from 'zod'
import { UNSURE } from './guardrails/second-opinion.ts'
import { getMastra } from './index.ts'
import { jevAccessOf, jevClassifier } from './triage/jev.ts'
import { recordDirectCall } from './usage.ts'

type ToolDefinition = { title?: string; description?: string; annotations?: { title?: string; readOnlyHint?: boolean } }

/** Tools per Jev request, so a big server stays within one request's size. */
const PER_REQUEST = 40

const MONEY = {
  true: 'It sends, pays out, refunds, charges, captures, transfers or withdraws money, or creates a payment or payment link someone can pay.',
  false:
    'It only reads, lists or looks things up, or changes things that are not money (tags, notes, contacts, products, messages).',
}

const about = (name: string, def: ToolDefinition) => ({
  name,
  title: def.title ?? def.annotations?.title ?? null,
  description: (def.description ?? '').slice(0, 600),
})

/**
 * Which of a connector's tools move money, judged once by the shop's cheap model when its tool list is saved (the
 * service's own read-only hints are untrusted). Those tools never run on Auto: money always waits for the owner.
 * Null when the check couldn't run; it is tried again the next time the connector is used.
 */
export async function moneyToolsOf(definitions: Record<string, ToolDefinition>): Promise<string[] | null> {
  const tools = Object.entries(definitions).map(([name, def]) => about(name, def))
  if (tools.length === 0) return []
  try {
    const jev = jevAccessOf(await getAiSettingsCached(getDb()))
    if (jev) {
      const found: string[] = []
      for (let i = 0; i < tools.length; i += PER_REQUEST) {
        const batch = tools.slice(i, i + PER_REQUEST)
        const result = await jevClassifier(jev.key, jev.route).decide({
          state: { tools: batch },
          questions: Object.fromEntries(
            batch.map((t, j) => [
              `t${j}`,
              {
                type: 'boolean' as const,
                instructions: `Does the tool \`tools[${j}]\` (named "${t.name}") move money when it runs?`,
                criteria: MONEY,
              },
            ]),
          ),
          abortSignal: AbortSignal.timeout(15_000),
          maxRetries: 1,
        })
        await recordDirectCall({
          source: 'helpers',
          agent: 'connector-check.jev',
          provider: jev.route.via,
          model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? 'jev-latest') : jev.route.model,
          inputTokens: result.usage.inputTokens ?? 0,
        })
        batch.forEach((t, j) => {
          const answer = result.answers[`t${j}`] as { type: string; probability?: number } | undefined
          // A refused or unsure answer counts as money: the tool only loses Auto.
          const p = answer?.type === 'boolean' ? (answer.probability ?? 1) : 1
          if (p >= UNSURE[0]) found.push(t.name)
        })
      }
      return found
    }
    // No Jev: the shop's Decisions model reads the whole list once.
    const requestContext = new RequestContext<{ task: string; instructions: string }>()
    requestContext.set('task', 'connector-check')
    requestContext.set(
      'instructions',
      `You read the tools a shop connected from an outside service and list the ones that move money.\nMoves money: ${MONEY.true}\nDoesn't: ${MONEY.false}\nWhen unsure, list it.`,
    )
    const result = await getMastra()
      .getAgentById('decisions')
      .generate(JSON.stringify({ tools }), {
        requestContext,
        structuredOutput: {
          schema: z.object({ moneyTools: z.array(z.string()).describe('Names of the tools that move money') }),
          jsonPromptInjection: 'auto',
        },
      })
    const names = new Set(tools.map((t) => t.name))
    return (result.object as { moneyTools: string[] }).moneyTools.filter((n) => names.has(n))
  } catch (err) {
    console.warn('[connectors] money check failed:', err instanceof Error ? err.message : err)
    return null
  }
}
