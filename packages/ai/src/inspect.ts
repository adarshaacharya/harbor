import type { AiRunExplanation, AiRunStep } from '@harbor/shared'
import { getMastra } from './index.ts'

const TOOL_LABELS: Record<string, string> = {
  searchProductsTool: 'Searched products',
  searchKnowledgeTool: 'Searched the knowledge base',
  sendProductPhotosTool: 'Attached product photos',
  updateCustomerProfileTool: 'Saved to the customer profile',
  placeOrderTool: 'Placed an order',
  checkOrdersTool: "Checked the customer's orders",
  findOrderTool: 'Looked up an order by number and phone',
  sendCodeTool: 'Sent a one-time code',
  invoiceLinkTool: 'Got an invoice link',
  referralCodeTool: 'Gave a refer-a-friend code',
  stampCardTool: 'Checked their stamp card',
  pointsTool: 'Looked up their points',
  sendPaymentLinkTool: 'Got a payment link',
  scheduleFollowUpTool: 'Planned a follow-up',
  addLabelTool: 'Added a label',
  skill: 'Followed a skill',
  assignChatTool: 'Assigned the chat',
  addNoteTool: 'Left a team note',
  handoverTool: 'Handed over to a teammate',
}

const label = (tool: string) =>
  TOOL_LABELS[tool] ?? (tool.startsWith('custom-') ? `Called ${tool.slice(7).replaceAll('-', ' ')}` : tool)

type Span = {
  spanType: string
  name: string
  attributes?: Record<string, unknown> | null
  input?: unknown
  output?: unknown
  error?: unknown
  startedAt: Date | string
  endedAt?: Date | string | null
}

const ms = (s: Span) => (s.endedAt ? new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime() : 0)
const text = (v: unknown) =>
  v && typeof v === 'object' && 'text' in v ? String((v as { text: unknown }).text ?? '') : ''

/**
 * Turns a Mastra trace into what a shop owner needs to see: the AI's thinking per step, each tool it
 * used with what went in and came out, tokens and time, and the instructions it had.
 */
export async function explainTrace(traceId: string): Promise<AiRunExplanation | null> {
  const store = await getMastra().getStorage()?.getStore('observability')
  const trace = await store?.getTrace({ traceId })
  const spans = ((trace?.spans ?? []) as Span[]).sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime(),
  )
  const run = spans.find((s) => s.spanType === 'agent_run')
  if (!run) return null

  const steps: AiRunStep[] = []
  for (const s of spans) {
    if (s.spanType === 'model_chunk' && s.attributes?.chunkType === 'reasoning') {
      const thought = text(s.output).trim()
      if (thought) steps.push({ kind: 'thinking', text: thought.slice(0, 1500) })
    }
    if (s.spanType === 'tool_call') {
      const tool = s.name.replace(/^tool: '?|'$/g, '')
      const error = s.error ? String((s.error as { message?: string }).message ?? s.error) : null
      steps.push({
        kind: 'tool',
        tool,
        label: label(tool),
        input: s.input ?? null,
        output: s.output ?? null,
        ok: !error && s.attributes?.success !== false,
        error,
        ms: ms(s),
      })
    }
  }
  const usage = spans
    .filter((s) => s.spanType === 'model_step')
    .map(
      (s) =>
        (s.attributes?.usage ?? {}) as {
          inputTokens?: number
          outputTokens?: number
          inputDetails?: { cacheRead?: number }
        },
    )
  const generation = spans.find((s) => s.spanType === 'model_generation')
  return {
    model: String(generation?.attributes?.model ?? ''),
    startedAt: new Date(run.startedAt).toISOString(),
    durationMs: ms(run),
    inputTokens: usage.reduce((n, u) => n + (u.inputTokens ?? 0), 0),
    outputTokens: usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0),
    cachedTokens: usage.reduce((n, u) => n + (u.inputDetails?.cacheRead ?? 0), 0),
    steps,
    reply: text(run.output),
    instructions: String(run.attributes?.instructions ?? ''),
  }
}
