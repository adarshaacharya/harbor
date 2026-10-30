import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Target } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAbility } from '@/hooks/use-ability'
import { goalsQuery, stopGoal } from '@/lib/api'
import { GoalSheet } from './goal-sheet'
import { nextStep } from './labels'

/** What the AI is working on in this chat, above the composer, with a way to stop it. */
export function GoalBar({ conversationId }: { conversationId: string }) {
  const queryClient = useQueryClient()
  const canStop = useAbility().can('update', 'Conversation')
  const { data: goals = [] } = useQuery(goalsQuery({ status: 'active', conversationId }))
  const stop = useMutation({
    mutationFn: stopGoal,
    onSuccess: () => {
      toast.success('The AI stopped working on that goal')
      void queryClient.invalidateQueries({ queryKey: ['goals'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const [open, setOpen] = useState<string | null>(null)
  if (goals.length === 0) return null
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-1.5 px-4">
      {goals.map((goal) => (
        <div key={goal.id} className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
          <Target className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{goal.objective}</span>
            <span className="text-muted-foreground">
              {' '}
              · {nextStep(goal)}
              {goal.maxAttempts > 1 && ` · ${goal.attempts}/${goal.maxAttempts} messages`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setOpen(goal.id)}
            className="shrink-0 font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Details
          </button>
          {canStop && (
            <button
              type="button"
              onClick={() => stop.mutate(goal.id)}
              disabled={stop.isPending}
              className="shrink-0 font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Stop
            </button>
          )}
        </div>
      ))}
      {/* Opens over the chat, so the team never loses their place. */}
      <GoalSheet goalId={open} onClose={() => setOpen(null)} />
    </div>
  )
}
