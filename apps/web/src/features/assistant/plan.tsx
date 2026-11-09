import type { UIMessage } from 'ai'
import { Check, PencilLine } from 'lucide-react'
import { useState } from 'react'
import { Rich } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isToolPart, toolName } from './chat-parts'

// The tool's key in the agent, or Mastra's id for it.
const PLAN_TOOL = new Set(['submitPlan', 'submit_plan'])

export type PlanAnswer = { runId: string; resumeData: { action: 'approved' | 'rejected'; feedback?: string } }

/** A plan the run paused on (Mastra's submit_plan), as the chat handler streams it. */
type Suspended = {
  runId: string
  toolCallId: string
  toolName: string
  suspendPayload?: { title?: string; plan?: string }
  resumed?: boolean
}

/** What the owner said, from the tool's answer once the run carried on. */
function answerOf(message: UIMessage, toolCallId: string) {
  const part = message.parts.find((p) => isToolPart(p) && p.toolCallId === toolCallId)
  if (!part || !isToolPart(part) || !PLAN_TOOL.has(toolName(part)) || part.state !== 'output-available') return null
  return (part.output as { submittedPlan?: { action?: string } } | undefined)?.submittedPlan?.action ?? null
}

/** Plans the agent submitted in this turn: the steps, then Approve plan or Change it. */
export function PlanCards({
  message,
  busy,
  onLink,
  onAnswer,
}: {
  message: UIMessage
  busy: boolean
  onLink: (href: string) => void
  onAnswer: (answer: PlanAnswer) => void
}) {
  const waiting = message.parts.flatMap((p) =>
    p.type === 'data-tool-call-suspended' && PLAN_TOOL.has((p.data as Suspended).toolName) ? [p.data as Suspended] : [],
  )
  // A reopened chat keeps only the answer of a plan, with its title.
  const answered = message.parts.flatMap((p): Suspended[] =>
    isToolPart(p) &&
    PLAN_TOOL.has(toolName(p)) &&
    p.state === 'output-available' &&
    !waiting.some((w) => w.toolCallId === p.toolCallId)
      ? [
          {
            runId: '',
            toolCallId: p.toolCallId,
            toolName: toolName(p),
            suspendPayload: { title: (p.output as { title?: string } | undefined)?.title },
            resumed: true,
          },
        ]
      : [],
  )
  const plans = [...waiting, ...answered]
  if (plans.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {plans.map((plan) => (
        <PlanCard
          key={plan.toolCallId}
          plan={plan}
          answer={answerOf(message, plan.toolCallId)}
          busy={busy}
          onLink={onLink}
          onAnswer={onAnswer}
        />
      ))}
    </div>
  )
}

function PlanCard({
  plan,
  answer,
  busy,
  onLink,
  onAnswer,
}: {
  plan: Suspended
  answer: string | null
  busy: boolean
  onLink: (href: string) => void
  onAnswer: (answer: PlanAnswer) => void
}) {
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const title = plan.suspendPayload?.title || 'Plan'
  const answered = plan.resumed || answer !== null
  // Once answered, only the title and what was decided stay; the steps carry on as the checklist.
  if (answered) {
    const approved = answer === 'approved'
    return (
      <div className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px]">
        {approved ? (
          <Check className="size-3.5 text-muted-foreground" />
        ) : (
          <PencilLine className="size-3.5 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate text-foreground">{title}</span>
        <span className="shrink-0 text-muted-foreground">
          {approved ? 'Approved' : answer ? 'Changes asked' : 'Answered'}
        </span>
      </div>
    )
  }
  const reply = (resumeData: PlanAnswer['resumeData']) => onAnswer({ runId: plan.runId, resumeData })
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3">
      <p className="text-[13px] font-medium text-foreground">Plan: {title}</p>
      {plan.suspendPayload?.plan && (
        <div className="text-[13px] leading-relaxed text-foreground">
          <Rich text={plan.suspendPayload.plan} onLink={onLink} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Nothing changes until you approve each step.</p>
      {changing ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (feedback.trim()) reply({ action: 'rejected', feedback: feedback.trim() })
          }}
        >
          <Input
            autoFocus
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="What to change"
            className="h-8 text-[13px]"
          />
          <Button size="sm" type="submit" variant="secondary" disabled={busy || !feedback.trim()}>
            Send
          </Button>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => reply({ action: 'approved' })}>
            Approve plan
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setChanging(true)}>
            Change it
          </Button>
        </div>
      )}
    </div>
  )
}
