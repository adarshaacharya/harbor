import { DefaultChatTransport, type UIMessage } from 'ai'
import { CircleAlert, CircleCheck, CircleDashed, Lightbulb, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { getShopId } from '@/lib/shop'

/** The chat transport for our streamed agent routes: same-origin cookies, plus the tab's shop. */
export const agentTransport = (api: string) =>
  new DefaultChatTransport({
    api,
    headers: (): Record<string, string> => {
      const shop = getShopId()
      return shop ? { 'X-Shop-Id': shop } : {}
    },
  })

/** The turn's text. Text before and after a tool call are separate parts: kept as separate paragraphs. */
export const messageText = (message: UIMessage) =>
  message.parts.flatMap((p) => (p.type === 'text' && p.text.trim() ? [p.text.trim()] : [])).join('\n\n')

type Part = UIMessage['parts'][number]
type ToolPart = Extract<Part, { type: `tool-${string}` }>
export const isToolPart = (part: Part): part is ToolPart => part.type.startsWith('tool-')
export const toolName = (part: ToolPart) => part.type.slice(5)

/** Thinking: open while the model thinks, closed once it is done (unless the reader opened it). */
function ReasoningRow({ text, running }: { text: string; running: boolean }) {
  const [open, setOpen] = useState<boolean>()
  const line = (
    <TraceLine status={running ? 'running' : undefined}>
      <TraceIcon>{running ? <LoaderCircle className="animate-spin" /> : <Lightbulb />}</TraceIcon>
      <TraceTitle>{running ? 'Thinking' : 'Thought'}</TraceTitle>
    </TraceLine>
  )
  if (!text) return line
  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-[13px] whitespace-pre-wrap">{text}</TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

/** A tool call: running while it runs, waiting on the owner's card, then done, declined or failed. */
function ToolRow({ part, label, streaming }: { part: ToolPart; label: string; streaming: boolean }) {
  const state = part.state as string
  const done = state === 'output-available'
  const waiting = state === 'approval-requested' || state === 'approval-responded'
  const declined = state === 'output-denied'
  const failed = state === 'output-error' || (!done && !waiting && !declined && !streaming)
  return (
    <TraceLine status={failed ? 'error' : done || declined ? undefined : waiting ? 'pending' : 'running'}>
      <TraceIcon>
        {failed ? (
          <CircleAlert />
        ) : done ? (
          <CircleCheck />
        ) : waiting || declined ? (
          <CircleDashed />
        ) : (
          <LoaderCircle className="animate-spin" />
        )}
      </TraceIcon>
      <TraceTitle className="whitespace-normal">{label}</TraceTitle>
    </TraceLine>
  )
}

/**
 * The steps of one agent turn (thinking and tools), as Trace rows. `labels` turns tool names into words
 * ("Checked stock"); `describe` can use the tool's input for a fuller line.
 */
export function AgentSteps({
  message,
  streaming,
  labels,
  describe,
}: {
  message: UIMessage
  streaming: boolean
  labels: Record<string, string>
  describe?: (name: string, input: Record<string, unknown>) => string | undefined
}) {
  const steps = message.parts.filter((p) => p.type === 'reasoning' || isToolPart(p))
  if (steps.length === 0) return null
  return (
    <Trace>
      {steps.map((part, i) => {
        if (part.type === 'reasoning') {
          // biome-ignore lint/suspicious/noArrayIndexKey: parts keep their order
          return <ReasoningRow key={i} text={part.text} running={streaming && part.state === 'streaming'} />
        }
        if (!isToolPart(part)) return null
        const name = toolName(part)
        const label =
          describe?.(name, (part.input ?? {}) as Record<string, unknown>) ??
          labels[name] ??
          (name.startsWith('custom-') ? `Called ${name.slice(7).replaceAll('-', ' ')}` : name)
        return <ToolRow key={part.toolCallId} part={part} label={label} streaming={streaming} />
      })}
    </Trace>
  )
}
