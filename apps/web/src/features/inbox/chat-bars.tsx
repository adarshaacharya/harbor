import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { AlarmClock, ChevronDown, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { approvalsQuery, cancelFollowUp, followUpQuery, goalsQuery, questionsQuery } from '@/lib/api'
import { ApprovalBar } from '../goals/approval-bar'
import { GoalBar } from '../goals/goal-bar'
import { QuestionBar } from '../goals/question-bar'

/**
 * What sits above the composer, one thing at a time: first anything that needs a decision (an approval, else a
 * question from the AI), then what the AI is working on (follow-ups and goals). With a decision showing, or more
 * than one thing going on, the AI's work folds into one line that opens.
 */
export function ChatBars({ conversationId }: { conversationId: string }) {
  const { data: approvals = [] } = useQuery(approvalsQuery(conversationId))
  const { data: questions = [] } = useQuery(questionsQuery(conversationId))
  const { data: goals = [] } = useQuery(goalsQuery({ status: 'active', conversationId }))
  const { data: followUp } = useQuery(followUpQuery(conversationId))
  const [open, setOpen] = useState(false)
  const asking = questions.some((q) => q.status === 'pending')
  const decision = approvals.length > 0 ? 'approval' : asking ? 'question' : null
  const working = goals.length + (followUp ? 1 : 0)

  const work = (
    <>
      <FollowUpBar conversationId={conversationId} />
      <GoalBar conversationId={conversationId} />
    </>
  )
  const summary = [
    ...goals.map((g) => g.objective),
    ...(followUp ? [`follow up ${formatDistanceToNowStrict(new Date(followUp.dueAt), { addSuffix: true })}`] : []),
  ]

  return (
    <>
      {decision === 'approval' && <ApprovalBar conversationId={conversationId} />}
      {decision === 'question' && <QuestionBar conversationId={conversationId} />}
      {working > 0 &&
        (!decision && working === 1 ? (
          work
        ) : (
          <Collapsible open={open} onOpenChange={setOpen} className="group/work mx-auto mb-2 w-full max-w-3xl px-4">
            <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-start text-xs text-muted-foreground hover:bg-accent/60">
              <Sparkles className="size-3.5 shrink-0 text-ai" />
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

/** The nudge the AI planned for this chat, with a way to call it off. */
function FollowUpBar({ conversationId }: { conversationId: string }) {
  const queryClient = useQueryClient()
  const { data: followUp } = useQuery(followUpQuery(conversationId))
  const cancel = useMutation({
    mutationFn: () => cancelFollowUp(conversationId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['follow-up', conversationId] }),
  })
  if (!followUp) return null
  const due = new Date(followUp.dueAt)
  return (
    <div className="mx-auto mb-2 w-full max-w-3xl px-4">
      <div className="flex items-center gap-2 rounded-lg bg-ai-soft px-3 py-2 text-xs text-foreground">
        <AlarmClock className="size-3.5 shrink-0 text-ai" />
        <span className="min-w-0 flex-1 truncate">
          AI will follow up {formatDistanceToNowStrict(due, { addSuffix: true })} if they don’t reply ·{' '}
          <span className="text-muted-foreground">{followUp.reason}</span>
        </span>
        <button
          type="button"
          onClick={() => cancel.mutate()}
          disabled={cancel.isPending}
          className="shrink-0 font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
