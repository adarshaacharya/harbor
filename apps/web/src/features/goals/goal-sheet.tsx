import type { GoalEventItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { CircleCheck, CircleDot, CircleSlash, CircleX, Clock, MessageSquare, StickyNote } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { ExplainSheet } from '@/features/inbox/explain-sheet'
import { useAbility } from '@/hooks/use-ability'
import { goalQuery, stopGoal } from '@/lib/api'
import { cn } from '@/lib/utils'
import { GOAL_KIND_LABEL, GOAL_STATUS_LABEL, nextStep } from './labels'

const EVENT: Record<GoalEventItem['kind'], { icon: typeof CircleDot; label: string; tone: string }> = {
  created: { icon: CircleDot, label: 'Started', tone: 'text-ai' },
  messaged: { icon: MessageSquare, label: 'Messaged the customer', tone: 'text-ai' },
  waiting: { icon: Clock, label: 'Decided to wait', tone: 'text-muted-foreground' },
  note: { icon: StickyNote, label: 'Note', tone: 'text-muted-foreground' },
  done: { icon: CircleCheck, label: 'Reached', tone: 'text-success' },
  failed: { icon: CircleX, label: 'Handed to the team', tone: 'text-destructive' },
  cancelled: { icon: CircleSlash, label: 'Stopped', tone: 'text-muted-foreground' },
}

/** One goal's story: what the AI did at each step and why, with a link to the chat. */
export function GoalSheet({ goalId, onClose }: { goalId: string | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const canStop = useAbility().can('update', 'Conversation')
  const { data: goal, isPending } = useQuery({ ...goalQuery(goalId ?? ''), enabled: Boolean(goalId) })
  const [why, setWhy] = useState<{ messageId: string | null; eventId: string | null } | null>(null)
  const stop = useMutation({
    mutationFn: stopGoal,
    onSuccess: () => {
      toast.success('The AI stopped working on that goal')
      void queryClient.invalidateQueries({ queryKey: ['goals'] })
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <Sheet open={goalId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle className="pe-6 leading-snug">{goal?.objective ?? 'Goal'}</SheetTitle>
          <SheetDescription>
            {goal ? `${GOAL_KIND_LABEL[goal.kind]} · ${goal.contactName ?? 'Customer'}` : 'Loading…'}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4 text-[13px]">
          {isPending && <Skeleton className="h-48" />}
          {goal && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    goal.status === 'active'
                      ? 'ai'
                      : goal.status === 'done'
                        ? 'success'
                        : goal.status === 'failed'
                          ? 'danger'
                          : 'muted'
                  }
                >
                  {GOAL_STATUS_LABEL[goal.status]}
                </Badge>
                <span className="text-muted-foreground">{nextStep(goal)}</span>
                {goal.kind !== 'restock_notice' && (
                  <span className="text-muted-foreground">
                    · {goal.attempts}/{goal.maxAttempts} messages
                  </span>
                )}
              </div>
              <Trace className="gap-3">
                {goal.events?.map((e) => {
                  const meta = EVENT[e.kind]
                  const line = (
                    <TraceLine status={e.kind === 'failed' ? 'error' : undefined}>
                      <TraceIcon>
                        <meta.icon className={meta.tone} />
                      </TraceIcon>
                      <TraceTitle className="text-foreground">{meta.label}</TraceTitle>
                      <TraceDescription>{format(new Date(e.createdAt), 'd MMM, HH:mm')}</TraceDescription>
                    </TraceLine>
                  )
                  return (
                    <div key={e.id} className="flex items-start gap-2">
                      {e.detail ? (
                        <TraceCollapsible defaultOpen={e.kind !== 'created'} className="flex-1">
                          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
                          <TraceCollapsibleContent className="text-[13px] text-pretty whitespace-pre-wrap">
                            {e.detail}
                          </TraceCollapsibleContent>
                        </TraceCollapsible>
                      ) : (
                        <div className="flex-1">{line}</div>
                      )}
                      {e.hasTrace && (
                        <button
                          type="button"
                          onClick={() =>
                            setWhy({ messageId: e.traceMessageId, eventId: e.traceMessageId ? null : e.id })
                          }
                          className="mt-0.5 shrink-0 text-xs font-medium text-ai hover:underline"
                        >
                          Why?
                        </button>
                      )}
                    </div>
                  )
                })}
              </Trace>
              <div className="flex flex-wrap gap-2">
                {goal.conversationId && (
                  <Button asChild variant="outline" size="sm">
                    <Link to="/inbox/$conversationId" params={{ conversationId: goal.conversationId }}>
                      Open the chat
                    </Link>
                  </Button>
                )}
                {canStop && goal.status === 'active' && (
                  <Button variant="ghost" size="sm" disabled={stop.isPending} onClick={() => stop.mutate(goal.id)}>
                    Stop this goal
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </SheetContent>
      <ExplainSheet
        messageId={why?.messageId ?? null}
        goalEventId={why?.eventId ?? null}
        onClose={() => setWhy(null)}
      />
    </Sheet>
  )
}
