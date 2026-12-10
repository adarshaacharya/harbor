import {
  BROADCAST_GROUPS,
  type BroadcastAudience,
  type BroadcastItem,
  type CustomerFieldItem,
  formatMoney,
  whatsAppStep,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Megaphone, MoreHorizontal, Plus, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { MarketingSwitch } from '@/features/marketing/switch'
import { templateLabel } from '@/features/templates/names'
import { useAbility } from '@/hooks/use-ability'
import {
  broadcastsQuery,
  cancelBroadcast,
  customerFieldsQuery,
  inboxesQuery,
  retryFailedBroadcast,
  templatesQuery,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { matchText } from './audience-builder'
import { NewBroadcastDialog } from './new-broadcast'
import { OptOutsButton } from './opt-outs'
import { TemplatesTab } from './templates'

const ROW_GRID =
  'grid items-center gap-x-4 grid-cols-[minmax(220px,1.5fr)_minmax(130px,1fr)_150px_80px_minmax(150px,1fr)_70px_28px]'

export function audienceText(a: BroadcastAudience, fields: CustomerFieldItem[] = []) {
  if (a.type === 'label') return `Label: ${a.label}`
  if (a.type === 'retry') return 'The ones that failed before'
  if (a.type === 'match') return matchText(a, fields)
  return a.type === 'all' ? 'All customers' : BROADCAST_GROUPS[a.type]
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0)

export function Broadcasts() {
  const { tab = 'broadcasts' } = getRouteApi('/_authenticated/broadcasts/').useSearch()
  const ability = useAbility()
  const { data: items = [], isPending } = useQuery(broadcastsQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: templates } = useQuery(templatesQuery)
  const { data: shop } = useQuery(workspaceQuery)
  const [creating, setCreating] = useState(false)
  // The same rule as Settings › Channels and Templates, so each empty state points to the step that works next.
  const step = whatsAppStep(inboxes)
  const approved = (templates?.items ?? []).filter((t) => t.status === 'APPROVED')
  const ready = step === 'ready' && approved.length > 0
  const canCreate = ability.can('create', 'Broadcast')

  const done = items.filter((b) => b.status !== 'scheduled')
  const sum = (key: keyof BroadcastItem['counts']) => done.reduce((n, b) => n + b.counts[key], 0)
  const recipients = sum('recipients')
  const stats: Stat[] = [
    { label: 'Broadcasts', value: done.length, hint: `${items.length - done.length} scheduled`, phoneHint: 'Sent' },
    {
      label: 'Delivered',
      value: `${pct(sum('delivered'), recipients)}%`,
      hint: `${sum('delivered')} of ${recipients} messages`,
    },
    { label: 'Read', value: `${pct(sum('read'), recipients)}%`, hint: `${sum('read')} opened on their phone` },
    { label: 'Replies', value: sum('replied'), hint: 'Customers who wrote back', phoneHint: 'Wrote back' },
    {
      label: 'Sold',
      value: formatMoney(sum('sales'), shop?.currency ?? 'USD'),
      hint: `${sum('orders')} orders within a week`,
    },
  ]

  return (
    <div className="@container/broadcasts flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title={<MarketingSwitch />}
        description="Send an approved WhatsApp template to a group of customers. Anyone who replied STOP is left out."
        actions={
          tab === 'broadcasts' && (
            <>
              <OptOutsButton />
              {canCreate && ready && (
                <Button onClick={() => setCreating(true)} className="max-md:h-10">
                  <Plus data-icon="inline-start" />
                  <span className="md:hidden">New</span>
                  <span className="max-md:hidden">New broadcast</span>
                </Button>
              )}
            </>
          )
        }
      />
      <nav aria-label="Broadcasts" className="mb-4 flex shrink-0 gap-5 border-b px-4 md:px-6">
        {(
          [
            ['broadcasts', 'Broadcasts', undefined],
            ['templates', 'Templates', templates?.items.length],
          ] as const
        ).map(([id, label, count]) => (
          <Link
            key={id}
            to="/broadcasts"
            search={id === 'broadcasts' ? {} : { tab: id }}
            aria-current={tab === id ? 'page' : undefined}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              tab === id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
            {!!count && <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>}
          </Link>
        ))}
      </nav>
      {tab === 'templates' ? (
        <div className="px-4 pb-10 md:px-6">
          <TemplatesTab />
        </div>
      ) : (
        <>
          {isPending && <Skeleton className="mx-4 mt-3 h-24 shrink-0 rounded-[10px] md:mx-6" />}
          {items.length > 0 && <StatStrip stats={stats} />}

          {!isPending && items.length === 0 && (
            <div className="mx-4 my-1 flex flex-col items-center gap-4 rounded-[14px] border border-dashed px-6 pt-14 pb-12 text-center md:mx-6">
              <span className="flex size-12 items-center justify-center rounded-xl bg-muted">
                <Megaphone className="size-6" />
              </span>
              <div className="flex max-w-110 flex-col gap-1.5">
                <span className="text-base font-semibold text-foreground">
                  {step === 'connect'
                    ? 'Connect WhatsApp to send broadcasts'
                    : step === 'business-account'
                      ? 'Add your WhatsApp Business Account ID'
                      : approved.length === 0
                        ? 'Get a template approved first'
                        : 'Send your first broadcast'}
                </span>
                <span className="text-pretty text-muted-foreground">
                  {step === 'connect'
                    ? 'Broadcasts go out from your WhatsApp Business number.'
                    : step === 'business-account'
                      ? 'Broadcasts send WhatsApp templates, and those live in your Business Account.'
                      : approved.length === 0
                        ? 'WhatsApp only sends approved templates in broadcasts. Review usually takes minutes.'
                        : 'Tell buyers about new arrivals, remind leads about what they asked for, or announce a festival sale.'}
                </span>
              </div>
              {step !== 'ready' && (
                <Button asChild>
                  <Link to="/settings/channels">{step === 'connect' ? 'Connect WhatsApp' : 'Open Channels'}</Link>
                </Button>
              )}
              {step === 'ready' && approved.length === 0 && (
                <Button asChild variant="outline">
                  <Link to="/broadcasts" search={{ tab: 'templates' }}>
                    Make a template
                  </Link>
                </Button>
              )}
              {ready && canCreate && (
                <Button onClick={() => setCreating(true)}>
                  <Plus data-icon="inline-start" />
                  New broadcast
                </Button>
              )}
            </div>
          )}

          {items.length > 0 && (
            <>
              <div className="mt-4 hidden @min-[960px]/broadcasts:block">
                <div className={cn(ROW_GRID, 'h-8.5 border-y px-7 text-xs text-muted-foreground')}>
                  <span>Broadcast</span>
                  <span>Audience</span>
                  <span>Status</span>
                  <span className="text-end">Sent to</span>
                  <span>Delivered · read</span>
                  <span className="text-end">Replies</span>
                  <span />
                </div>
                {items.map((b) => (
                  <BroadcastRow key={b.id} broadcast={b} />
                ))}
              </div>
              <ul className="mt-3 flex flex-col divide-y border-y @min-[960px]/broadcasts:hidden">
                {items.map((b) => (
                  <BroadcastCard key={b.id} broadcast={b} />
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {creating && <NewBroadcastDialog onClose={() => setCreating(false)} />}
    </div>
  )
}

function StatusPill({ broadcast: b }: { broadcast: BroadcastItem }) {
  const when = (iso: string) => format(new Date(iso), 'd MMM, h:mm a')
  const styles = {
    scheduled: 'bg-muted text-foreground',
    sending: 'bg-warning/15 text-warning-foreground',
    sent: 'bg-success/12 text-success-foreground',
    cancelled: 'bg-muted text-muted-foreground',
  }
  const label = {
    scheduled: `Scheduled · ${when(b.scheduledAt)}`,
    sending: b.waitingUntil
      ? `Daily limit reached · goes on ${format(new Date(b.waitingUntil), 'h:mm a')}`
      : `Sending · ${b.counts.recipients - b.counts.pending}/${b.counts.recipients}`,
    sent: `Sent · ${when(b.completedAt ?? b.scheduledAt)}`,
    cancelled: 'Cancelled',
  }[b.status]
  return (
    <span
      className={cn(
        'inline-flex w-fit max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium',
        styles[b.status],
      )}
    >
      {label}
    </span>
  )
}

function Delivery({ broadcast: b }: { broadcast: BroadcastItem }) {
  const queryClient = useQueryClient()
  const canSend = useAbility().can('create', 'Broadcast')
  const { recipients, delivered, read, failed } = b.counts
  const retry = useMutation({
    mutationFn: () => retryFailedBroadcast(b.id),
    onSuccess: ({ count }) => {
      toast.success(`Sending again to ${count}`)
      void queryClient.invalidateQueries({ queryKey: ['broadcasts'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!recipients) return <span className="text-faint-foreground">—</span>
  return (
    <span className="flex flex-col gap-1">
      <span className="flex h-1.5 w-full max-w-44 overflow-hidden rounded-full bg-muted">
        <span className="bg-success" style={{ width: `${pct(read, recipients)}%` }} />
        <span className="bg-success/45" style={{ width: `${pct(delivered - read, recipients)}%` }} />
        <span className="bg-destructive" style={{ width: `${pct(failed, recipients)}%` }} />
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {pct(delivered, recipients)}% delivered · {pct(read, recipients)}% read
        {failed > 0 && <span className="text-destructive"> · {failed} failed</span>}
      </span>
      {failed > 0 && b.status === 'sent' && canSend && (
        <button
          type="button"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
          className="w-fit text-xs font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
        >
          Send again to the {failed} that failed
        </button>
      )}
    </span>
  )
}

function BroadcastMenu({ broadcast: b }: { broadcast: BroadcastItem }) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const cancel = useMutation({
    mutationFn: () => cancelBroadcast(b.id),
    onSuccess: () => {
      toast.success(`Cancelled ${b.name}`)
      void queryClient.invalidateQueries({ queryKey: ['broadcasts'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!ability.can('update', 'Broadcast') || (b.status !== 'scheduled' && b.status !== 'sending')) return <span />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${b.name}`} className="size-7">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem variant="destructive" onClick={() => cancel.mutate()}>
          <XCircle />
          {b.status === 'scheduled' ? 'Cancel broadcast' : 'Stop sending'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function BroadcastRow({ broadcast: b }: { broadcast: BroadcastItem }) {
  const { data: fields = [] } = useQuery(customerFieldsQuery)
  return (
    <div className={cn(ROW_GRID, 'min-h-15 border-b px-7 py-2.5')}>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{b.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {templateLabel(b.templateName)} · {b.inbox.name}
        </span>
      </span>
      <span className="truncate text-muted-foreground">{audienceText(b.audience, fields)}</span>
      <StatusPill broadcast={b} />
      <span className="text-end tabular-nums">{b.counts.recipients || '—'}</span>
      <Delivery broadcast={b} />
      <span className="flex flex-col items-end tabular-nums">
        {b.counts.replied || <span className="text-faint-foreground">0</span>}
        {b.counts.orders > 0 && (
          <span className="text-xs text-success">
            {b.counts.orders} {b.counts.orders === 1 ? 'order' : 'orders'}
          </span>
        )}
      </span>
      <BroadcastMenu broadcast={b} />
    </div>
  )
}

function BroadcastCard({ broadcast: b }: { broadcast: BroadcastItem }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium text-foreground">{b.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {audienceText(b.audience)} · {b.counts.recipients} customers · {b.counts.replied} replies
            {b.counts.orders > 0 ? ` · ${b.counts.orders} orders` : ''}
          </span>
        </span>
        <BroadcastMenu broadcast={b} />
      </span>
      <StatusPill broadcast={b} />
      <Delivery broadcast={b} />
    </li>
  )
}
