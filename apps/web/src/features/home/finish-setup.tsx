import type { SetupTask } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { StepTick } from '@/components/step-tick'
import { Button } from '@/components/ui/button'
import { SuggestSetupDialog } from '@/features/agents/setup'
import { AddTeammateDialog } from '@/features/settings/team'
import { useAbility } from '@/hooks/use-ability'
import { useCurrentUser } from '@/hooks/use-current-user'
import { onboardingQuery, passTailorStep, passTeamStep } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * What setup leaves for after the shop is open (Gorgias's go-live checklist, Shopify's setup tasks on Home): try the
 * AI, tailor it, add the team. Each ticks itself when its data exists; the card goes once all three are done.
 */
export function FinishSetup() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const me = useCurrentUser()
  const { data: status } = useQuery({ ...onboardingQuery, enabled: canEdit })
  const [tailoring, setTailoring] = useState(false)
  const [adding, setAdding] = useState(false)
  const save = (status: Awaited<ReturnType<typeof passTeamStep>>) =>
    queryClient.setQueryData(onboardingQuery.queryKey, status)
  const skipTailor = useMutation({
    mutationFn: passTailorStep,
    onSuccess: save,
    onError: (e) => toast.error(e.message),
  })
  const justMe = useMutation({ mutationFn: passTeamStep, onSuccess: save, onError: (e) => toast.error(e.message) })

  if (!canEdit || !status) return null
  const left = (['try', 'tailor', 'team'] as const satisfies readonly SetupTask[]).filter((t) => !status.done[t])
  if (left.length === 0) return null

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Finish setup · {3 - left.length} of 3
      </h2>
      <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-background">
        <Task done={status.done.try} title="Try your AI">
          <Button size="sm" variant="outline" asChild>
            <Link to="/agents/$agentId" params={{ agentId: 'sales' }}>
              Try it
            </Link>
          </Button>
        </Task>
        <Task done={status.done.tailor} title="Get skills and routines picked for your shop">
          <Button size="sm" variant="ghost" disabled={skipTailor.isPending} onClick={() => skipTailor.mutate()}>
            Skip
          </Button>
          <Button size="sm" variant="outline" onClick={() => setTailoring(true)}>
            Suggest
          </Button>
        </Task>
        <Task done={status.done.team} title="Add the people who answer chats">
          <Button size="sm" variant="ghost" disabled={justMe.isPending} onClick={() => justMe.mutate()}>
            Just me
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            Add
          </Button>
        </Task>
      </ul>
      <SuggestSetupDialog open={tailoring} onOpenChange={setTailoring} />
      <AddTeammateDialog
        open={adding}
        onOpenChange={(open) => {
          setAdding(open)
          if (!open) void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
        }}
        myRole={me?.role ?? 'owner'}
      />
    </section>
  )
}

/** One task: its tick pops in when it's done, and its buttons fade away. */
function Task({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex min-h-12 items-center gap-3 px-4 py-2">
      <StepTick state={done ? 'done' : 'later'} />
      <span
        className={cn(
          'min-w-0 flex-1 truncate transition-colors duration-300',
          done ? 'text-muted-foreground line-through' : 'font-medium',
        )}
      >
        {title}
      </span>
      <AnimatePresence initial={false}>
        {!done && (
          <motion.span
            exit={{ opacity: 0, x: 6 }}
            transition={{ duration: 0.2 }}
            className="flex shrink-0 items-center gap-1"
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </li>
  )
}
