import type { AiPermissions, PermissionMode } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Ban, CheckCircle2, Hand } from 'lucide-react'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { permissionsQuery, savePermissions } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { AllowRules } from './allow-rules'
import { GuardrailsPanel } from './guardrails'

type Row = {
  key: Exclude<keyof AiPermissions, 'guardrails'>
  title: string
  desc: string
  modes: readonly PermissionMode[]
  ask?: string
}

const ROWS: Row[] = [
  {
    key: 'nudges',
    title: 'Follow-ups and goal messages',
    desc: 'Messages the AI starts itself: follow-ups, payment reminders, cash-on-delivery checks, restock alerts.',
    modes: ['auto', 'ask', 'never'],
    ask: 'Each one waits as a draft for a teammate to send.',
  },
  {
    key: 'paymentLinks',
    title: 'Payment links',
    desc: 'Sending payment links (card or wallet) for orders.',
    modes: ['auto', 'ask', 'never'],
    ask: 'A teammate approves before the link goes out.',
  },
  {
    key: 'customActions',
    title: 'Your custom actions',
    desc: 'AI tools that change something in your systems (bookings, courier pickups…).',
    modes: ['auto', 'ask', 'never'],
    ask: 'A teammate approves each call; then the AI tells the customer how it went.',
  },
  {
    key: 'orders',
    title: 'Placing orders',
    desc: 'Orders still wait for a teammate to confirm.',
    modes: ['auto', 'never'],
  },
  { key: 'photos', title: 'Sending product photos', desc: 'Photos from your catalogue.', modes: ['auto', 'never'] },
  {
    key: 'bookings',
    title: 'Bookings',
    desc: 'Booking, moving and cancelling a customer’s own appointments, at open times only.',
    modes: ['auto', 'never'],
  },
  {
    key: 'orderChanges',
    title: 'Confirming and cancelling orders',
    desc: 'Following your Orders skill. Marking orders paid is always yours.',
    modes: ['auto', 'ask', 'never'],
    ask: 'You approve each one.',
  },
  {
    key: 'returns',
    title: 'Returns and exchanges',
    desc: 'Auto accepts only returns that fit your Returns skill. Refunds always wait for you.',
    modes: ['auto', 'ask', 'never'],
    ask: 'You accept or decline each one.',
  },
]

const MODE = {
  auto: { label: 'Auto', icon: CheckCircle2, active: 'bg-background text-foreground shadow-xs' },
  ask: { label: 'Ask me', icon: Hand, active: 'bg-background text-foreground shadow-xs' },
  never: { label: 'Never', icon: Ban, active: 'bg-background text-destructive shadow-xs' },
} as const

/** What the AI may do on its own, what needs a teammate's OK, and what it never does. */
export function SettingsAiPermissions() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(permissionsQuery)
  const save = useMutation({
    mutationFn: savePermissions,
    onSuccess: (saved) => {
      queryClient.setQueryData(permissionsQuery.queryKey, saved)
      toast.success('AI permissions saved')
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <ContentSection
      title="AI permissions"
      desc="What the AI does on its own, what waits for your OK, and what it never does."
    >
      {!data && <Skeleton className="h-80 rounded-xl" />}
      {data && (
        <SettingsBox className="divide-y">
          <Link
            to="/settings/channels"
            className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-accent"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium text-foreground">Replies to customers</span>
              <span className="text-xs text-muted-foreground">Set for each channel: Off, Drafts or Auto.</span>
            </div>
            <span className="text-xs font-medium text-primary">Channels →</span>
          </Link>
          {ROWS.map((row) => {
            const value = data[row.key] as PermissionMode
            return (
              <div key={row.key} className="flex flex-col gap-2 px-4 py-3.5 md:flex-row md:items-center md:gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium text-foreground">{row.title}</span>
                  <span className="text-xs text-muted-foreground">{row.desc}</span>
                </div>
                <fieldset aria-label={row.title} className="flex shrink-0 gap-0.5 rounded-lg bg-muted p-0.5">
                  {row.modes.map((mode) => {
                    const meta = MODE[mode]
                    const on = value === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={on}
                        title={mode === 'ask' ? row.ask : undefined}
                        disabled={!canEdit || save.isPending}
                        onClick={() => !on && save.mutate({ ...data, [row.key]: mode })}
                        className={cn(
                          'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60',
                          on && meta.active,
                        )}
                      >
                        <meta.icon className="size-3.5" />
                        {meta.label}
                      </button>
                    )
                  })}
                </fieldset>
              </div>
            )
          })}
        </SettingsBox>
      )}
      {data && <AllowRules canEdit={canEdit} />}
      {data && <GuardrailsPanel permissions={data} canEdit={canEdit} />}
    </ContentSection>
  )
}
