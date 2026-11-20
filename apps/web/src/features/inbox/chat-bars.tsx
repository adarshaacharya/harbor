import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { approvalsQuery, goalsQuery, questionsQuery } from '@/lib/api'
import { ApprovalBar } from '../goals/approval-bar'
import { GoalBar } from '../goals/goal-bar'
import { QuestionBar } from '../goals/question-bar'
import { HandoverNoteCard } from './handover-note'

/**
 * What sits above the composer, one thing at a time: first anything that needs a decision (an approval, else a
 * question from the AI), then what the AI is working on (its follow-ups, planned nudges included). With a decision showing, or more
 * than one thing going on, the AI's work folds into one line that opens.
 */
export function ChatBars({ conversationId }: { conversationId: string }) {
  const { data: approvals = [] } = useQuery(approvalsQuery(conversationId))
  const { data: questions = [] } = useQuery(questionsQuery(conversationId))
  const { data: goals = [] } = useQuery(goalsQuery({ status: 'active', conversationId }))
  const [open, setOpen] = useState(false)
  const asking = questions.some((q) => q.status === 'pending')
  const decision = approvals.length > 0 ? 'approval' : asking ? 'question' : null
  const working = goals.length

  const work = <GoalBar conversationId={conversationId} />
  const summary = goals.map((g) => g.objective)

  return (
    <>
      {/* The AI's note for whoever took the chat, unless something there needs a decision first. */}
      {!decision && <HandoverNoteCard conversationId={conversationId} />}
      {decision === 'approval' && <ApprovalBar conversationId={conversationId} />}
      {decision === 'question' && <QuestionBar conversationId={conversationId} />}
      {working > 0 &&
        (!decision && working === 1 ? (
          work
        ) : (
          <Collapsible open={open} onOpenChange={setOpen} className="group/work mx-auto mb-2 w-full max-w-3xl px-4">
            <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-start text-xs text-muted-foreground hover:bg-accent/60">
              <span className="min-w-0 flex-1 truncate">
                AI is working on {working === 1 ? 'one thing' : `${working} things`}: {summary.join(' · ')}
              </span>
              <ChevronDown className="size-3.5 shrink-0 transition-transform group-data-[state=open]/work:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="CollapsibleContent">
              <div className="-mx-4 pt-1.5">{work}</div>
            </CollapsibleContent>
          </Collapsible>
        ))}
    </>
  )
}
