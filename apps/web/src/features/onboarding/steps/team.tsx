import { SHOP_ROLES } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import { AddTeammateDialog, roleHelp, roleLabel } from '@/features/settings/team'
import { useCurrentUser } from '@/hooks/use-current-user'
import { onboardingQuery, passTeamStep, teamQuery } from '@/lib/api'
import { TeamPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'

/** Optional: the people who answer chats with the AI. Moving on counts, with or without adding anyone. */
export function TeamStep({ onNext, onBack }: StepProps) {
  const queryClient = useQueryClient()
  const me = useCurrentUser()
  const [adding, setAdding] = useState(false)
  const { data: members = [], isPending } = useQuery(teamQuery)
  const pass = useMutation({
    mutationFn: passTeamStep,
    onSuccess: (status) => {
      queryClient.setQueryData(onboardingQuery.queryKey, status)
      onNext()
    },
  })
  const alone = members.length <= 1

  return (
    <StepLayout
      title="Add your team"
      desc="People who answer chats when the AI hands over and confirm orders."
      onBack={onBack}
      next={{
        label: alone ? 'Skip for now' : 'Continue',
        pending: pass.isPending,
        onClick: () => pass.mutate(),
        hint: alone ? 'You can add people later in Settings' : undefined,
      }}
      preview={<TeamPreview team={members} />}
    >
      {isPending ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
              <ContactAvatar name={m.name || m.email} className="[&>span:first-child]:size-8.5" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 font-medium">
                  {m.name}
                  {m.you && <Badge variant="muted">You</Badge>}
                </span>
                <span className="truncate text-sm text-muted-foreground">{m.email}</span>
              </span>
              <span className="text-sm text-muted-foreground">{roleLabel[m.role]}</span>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" className="self-start" onClick={() => setAdding(true)}>
        <UserPlus data-icon="inline-start" />
        Add teammate
      </Button>
      <dl className="grid gap-2.5 sm:grid-cols-2">
        {SHOP_ROLES.filter((r) => r !== 'owner').map((r) => (
          <div key={r} className="flex flex-col gap-0.5 rounded-[10px] bg-sidebar px-3.5 py-3 text-sm">
            <dt className="font-medium">{roleLabel[r]}</dt>
            <dd className="text-muted-foreground">{roleHelp[r]}</dd>
          </div>
        ))}
      </dl>
      {pass.error && (
        <Alert variant="destructive">
          <AlertDescription>{pass.error.message}</AlertDescription>
        </Alert>
      )}
      <AddTeammateDialog open={adding} onOpenChange={setAdding} myRole={me?.role ?? 'owner'} />
    </StepLayout>
  )
}
