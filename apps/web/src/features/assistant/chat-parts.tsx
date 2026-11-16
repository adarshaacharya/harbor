import { DefaultChatTransport, type UIMessage } from 'ai'
import { Circle, CircleAlert, CircleCheck, CircleDashed, Lightbulb, LoaderCircle } from 'lucide-react'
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
import { cn } from '@/lib/utils'
import { UndoLink } from '../changes/undo'
import { type ChatJobs, JobCard } from './jobs'
import { TEAM_TOOL_PREFIX, TeamCard } from './team-card'

/**
 * The chat transport for our streamed agent routes: same-origin cookies, plus the tab's shop. With `reconnect`,
 * the chat can pick up a reply still being written (useChat's resumeStream) from that route, and sends only its
 * newest message: the server keeps the chat.
 */
export const agentTransport = (api: string, reconnect?: (chatId: string) => string) =>
  new DefaultChatTransport({
    api,
    headers: (): Record<string, string> => {
      const shop = getShopId()
      return shop ? { 'X-Shop-Id': shop } : {}
    },
    prepareSendMessagesRequest: reconnect
      ? ({ id, messages, body, trigger, messageId }) => ({
          body: { ...body, id, messages: messages.slice(-1), trigger, messageId },
        })
      : undefined,
    prepareReconnectToStreamRequest: reconnect ? ({ id, headers }) => ({ api: reconnect(id), headers }) : undefined,
  })

/** The turn's text. Text before and after a tool call are separate parts: kept as separate paragraphs. */
export const messageText = (message: UIMessage) =>
  message.parts.flatMap((p) => (p.type === 'text' && p.text.trim() ? [p.text.trim()] : [])).join('\n\n')

type Part = UIMessage['parts'][number]
export type ToolPart = Extract<Part, { type: `tool-${string}` }>
export const isToolPart = (part: Part): part is ToolPart => part.type.startsWith('tool-')
export const toolName = (part: ToolPart) => part.type.slice(5)

/** A step with no label of its own, in words rather than its code name: "applyPrepared" reads "Apply prepared". */
export const stepWords = (name: string) => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[-_]/g, ' ')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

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
  const undo = done ? undoBatch(part.output) : undefined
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
      {undo && <UndoLink batchId={undo} />}
    </TraceLine>
  )
}

/** The batch a finished change can be undone by (prices, stock, product details, the shop page). */
const undoBatch = (output: unknown) => {
  const undo = (output as { undo?: unknown } | undefined)?.undo
  return typeof undo === 'string' ? undo : undefined
}

type ChecklistItem = { label: string; status: 'pending' | 'running' | 'done' | 'failed' | 'skipped' }

/** Steps ticked off as they happen: a plan's changes, or the agent's task list for a longer job. */
function Checklist({ items }: { items: ChecklistItem[] }) {
  return (
    <Trace className="gap-1.5 pl-6">
      {items.map((item, i) => (
        <TraceLine
          // biome-ignore lint/suspicious/noArrayIndexKey: steps keep their order
          key={i}
          status={item.status === 'failed' ? 'error' : item.status === 'running' ? 'running' : undefined}
        >
          <TraceIcon>
            {item.status === 'done' ? (
              <CircleCheck />
            ) : item.status === 'failed' ? (
              <CircleAlert />
            ) : item.status === 'running' ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Circle className={item.status === 'skipped' ? 'opacity-50' : undefined} />
            )}
          </TraceIcon>
          {/* No shimmer here: on wrapped text it paints nothing; the spinner shows it's running. */}
          <TraceTitle className={cn('whitespace-normal shimmer-none', item.status === 'skipped' && 'line-through')}>
            {item.label}
          </TraceTitle>
        </TraceLine>
      ))}
    </Trace>
  )
}

type PlanStep = ChecklistItem & { index: number }

/** A plan's steps: from its result once it ran, live from its progress parts while it runs. */
function planSteps(message: UIMessage, part: ToolPart): ChecklistItem[] {
  if (part.state === 'output-available') {
    const steps = (part.output as { steps?: ChecklistItem[] } | undefined)?.steps
    if (steps) return steps
  }
  const live = message.parts.flatMap((p) => (p.type === 'data-plan-step' ? [p.data as PlanStep] : []))
  return live.sort((a, b) => a.index - b.index)
}

/** The agent's task list (Mastra's task tools), as it last left it in this turn. */
const TASK_TOOLS = new Set(['task_write', 'task_update', 'task_complete', 'task_check'])
type Task = { content: string; activeForm?: string; status: 'pending' | 'in_progress' | 'completed' }
function taskList(message: UIMessage): ChecklistItem[] {
  const last = message.parts.findLast(
    (p) =>
      isToolPart(p) &&
      TASK_TOOLS.has(toolName(p)) &&
      p.state === 'output-available' &&
      Array.isArray((p.output as { tasks?: unknown } | undefined)?.tasks),
  )
  const tasks = last && isToolPart(last) ? (last.output as { tasks: Task[] }).tasks : []
  return tasks.map((t) => ({
    label: t.status === 'in_progress' ? t.activeForm || t.content : t.content,
    status: t.status === 'completed' ? 'done' : t.status === 'in_progress' ? 'running' : 'pending',
  }))
}

/** Steps that aren't the owner's business: a submitted plan has its own card, memory upkeep is internal. */
const HIDDEN_STEPS = new Set(['submitPlan', 'updateWorkingMemory'])

/**
 * The steps of one agent turn (thinking and tools), as Trace rows. `labels` turns tool names into words
 * ("Checked stock"); `describe` can use the tool's input for a fuller line.
 */
export function AgentSteps({
  message,
  streaming,
  labels,
  describe,
  jobs,
}: {
  message: UIMessage
  streaming: boolean
  labels: Record<string, string>
  describe?: (name: string, input: Record<string, unknown>) => string | undefined
  /** Background jobs by the handoff that started them: a handoff shows as its job's card. */
  jobs?: ChatJobs
}) {
  // Task tools show as the checklist and a submitted plan as its own card, so neither gets a row.
  const shown = message.parts.filter(
    (p) =>
      p.type === 'reasoning' ||
      (isToolPart(p) &&
        !TASK_TOOLS.has(toolName(p)) &&
        !HIDDEN_STEPS.has(toolName(p)) &&
        // A background job's own step: its card shows it.
        !jobs?.stepIds.has(p.toolCallId)),
  )
  // Thinking in a row (one per turn of a longer reply) reads as one Thought.
  const steps = shown.reduce<typeof shown>((rows, p) => {
    const last = rows.at(-1)
    if (p.type === 'reasoning' && last?.type === 'reasoning') {
      rows[rows.length - 1] = { ...last, text: [last.text, p.text].filter(Boolean).join('\n\n'), state: p.state }
    } else rows.push(p)
    return rows
  }, [])
  const tasks = taskList(message)
  if (steps.length === 0 && tasks.length === 0) return null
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
          (name.startsWith('custom-') ? `Called ${name.slice(7).replaceAll('-', ' ')}` : stepWords(name))
        // A task handed to someone on the team: who took it and their answer.
        if (name.startsWith(TEAM_TOOL_PREFIX)) return <TeamCard key={part.toolCallId} part={part} name={name} />
        // A handoff to a helper agent that runs in the background (Mastra names it agent-<name>): its job card.
        if (jobs && name.startsWith('agent-')) {
          const view = jobs.byCall.get(part.toolCallId) ?? { toolCallId: part.toolCallId, job: undefined, steps: [] }
          return <JobCard key={part.toolCallId} view={view} label={label} labels={labels} jobs={jobs} />
        }
        const row = <ToolRow key={part.toolCallId} part={part} label={label} streaming={streaming} />
        const plan = name === 'planChanges' ? planSteps(message, part) : []
        if (plan.length === 0) return row
        return (
          <div key={part.toolCallId} className="flex flex-col gap-1.5">
            {row}
            <Checklist items={plan} />
          </div>
        )
      })}
      {tasks.length > 0 && <Checklist items={tasks} />}
    </Trace>
  )
}
