import type { UIMessage } from 'ai'
import { MessageCircleQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isToolPart, toolName } from './chat-parts'

// The tool's key in the agent, or Mastra's id for it.
const QUESTION_TOOL = new Set(['askQuestion', 'ask_question'])

/** A question the run paused on (ask_question), as the chat handler streams it. */
type Asked = {
  toolCallId: string
  toolName: string
  suspendPayload?: { question?: string; options?: { label: string; description?: string }[] }
  resumed?: boolean
}

/**
 * Questions the agent asked in this turn: the question and a button per choice. Tapping one sends it as the owner's
 * reply, and the paused run carries on with it (Mastra resumes on the next message); typing an answer works too.
 */
export function QuestionCards({
  message,
  busy,
  onAnswer,
}: {
  message: UIMessage
  busy: boolean
  onAnswer: (answer: string) => void
}) {
  const asked = message.parts.flatMap((p) =>
    p.type === 'data-tool-call-suspended' && QUESTION_TOOL.has((p.data as Asked).toolName) ? [p.data as Asked] : [],
  )
  const done = (id: string) =>
    message.parts.some(
      (p) => isToolPart(p) && QUESTION_TOOL.has(toolName(p)) && p.toolCallId === id && p.state === 'output-available',
    )
  const waiting = asked.filter((q) => !q.resumed && !done(q.toolCallId))
  if (waiting.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {waiting.map((q) => (
        <div key={q.toolCallId} className="flex flex-col gap-2.5 rounded-xl border bg-card p-3">
          <p className="flex items-start gap-2 text-[13px] font-medium text-foreground">
            <MessageCircleQuestion className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            {q.suspendPayload?.question}
          </p>
          {q.suspendPayload?.options?.length ? (
            <div className="flex flex-wrap gap-2">
              {q.suspendPayload.options.map((o) => (
                <Button
                  key={o.label}
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  title={o.description}
                  onClick={() => onAnswer(o.label)}
                >
                  {o.label}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Type your answer below.</p>
          )}
        </div>
      ))}
    </div>
  )
}
