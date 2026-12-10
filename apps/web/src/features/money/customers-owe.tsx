import { formatMoney, formatMoneyTotals, type OwingCustomer, totalsByCurrency } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { ArrowDownWideNarrow, Bell } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ViewTabs } from '@/components/data/view-tabs'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { customersOweQuery, remindCustomers } from '@/lib/api'
import { cn } from '@/lib/utils'

type When = 'late' | 'week' | 'later' | 'none'
type Sort = 'owed' | 'oldest'

/** Which tab a customer sits in, by the earliest day they said they'd pay (Khatabook's Pending / Today / Upcoming). */
const whenOf = (c: OwingCustomer): When =>
  c.lateDays === null ? 'none' : c.lateDays > 0 ? 'late' : c.lateDays > -7 ? 'week' : 'later'

const day = (iso: string) => format(new Date(`${iso}T00:00`), 'EEE d MMM')

/**
 * Everyone who owes the shop (the khata across the shop): who's late, who's due this week, and reminding the ones
 * the team picks. The AI writes each reminder in the customer's chat, once.
 */
export function CustomersOwe() {
  const queryClient = useQueryClient()
  const { data } = useQuery(customersOweQuery())
  const canRemind = useAbility().can('update', 'Order')
  const [picking, setWhen] = useState<When>()
  const [sort, setSort] = useState<Sort>('owed')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const remind = useMutation({
    mutationFn: (ids: string[]) => remindCustomers(ids),
    onSuccess: (r) => {
      setPicked(new Set())
      void queryClient.invalidateQueries({ queryKey: ['money', 'customers-owe'] })
      if (r.reminded.length) toast.success(`Reminding ${r.reminded.join(', ')}`)
      for (const s of r.skipped) toast(`${s.name}: ${s.why}`)
    },
    onError: (err) => toast.error(err.message),
  })

  if (!data) return <Skeleton className="h-40 rounded-[10px]" />
  const currency = data[0]?.currency
  const money = (n: number, c = currency) => (c ? formatMoney(n, c) : '')
  const groups = { late: [], week: [], later: [], none: [] } as Record<When, OwingCustomer[]>
  for (const c of data) groups[whenOf(c)].push(c)
  // Opens on the first group with anyone in it, so it never starts on an empty list.
  const filled = (Object.keys(groups) as When[]).filter((w) => groups[w].length)
  const when = picking ?? filled[0] ?? 'late'
  const rows = [...groups[when]].sort((a, b) =>
    sort === 'owed' ? b.owed - a.owed : (b.lateDays ?? -9999) - (a.lateDays ?? -9999),
  )
  // What this group owes, each currency apart.
  const owedHere = rows.length
    ? formatMoneyTotals(
        totalsByCurrency(rows.map((r) => ({ currency: r.currency, total: r.owed }))),
        rows[0]?.currency ?? '',
      )
    : undefined
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.contactId))

  return (
    <div className="relative flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* Only the groups with someone in them; one group alone needs no switch. */}
        {filled.length > 1 || !filled.includes(when) ? (
          <ViewTabs
            label="When"
            className="w-fit max-w-full"
            value={when}
            onChange={(w) => {
              setWhen(w)
              setPicked(new Set())
            }}
            tabs={(
              [
                { value: 'late', label: 'Late' },
                { value: 'week', label: 'This week' },
                { value: 'later', label: 'Later' },
                { value: 'none', label: 'No day' },
              ] as const
            )
              .filter((t) => groups[t.value].length || t.value === when)
              .map((t) => ({ ...t, count: groups[t.value].length }))}
          />
        ) : null}
        {owedHere && <span className="ms-auto text-muted-foreground tabular-nums max-md:hidden">{owedHere}</span>}
        <Button
          size="sm"
          variant="ghost"
          className={cn('text-muted-foreground', !owedHere && 'ms-auto', 'max-md:ms-auto')}
          onClick={() => setSort(sort === 'owed' ? 'oldest' : 'owed')}
        >
          <ArrowDownWideNarrow data-icon="inline-start" />
          {sort === 'owed' ? 'Most owed' : 'Latest first'}
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-muted-foreground">
          {when === 'late' ? 'Nobody is late.' : when === 'none' ? 'Every customer has a day to pay.' : 'Nobody here.'}
        </p>
      ) : (
        <div className="divide-y overflow-hidden rounded-[10px] border">
          <div className="flex items-center gap-3 bg-sidebar px-3.5 py-2 text-xs text-muted-foreground md:px-4.5">
            {canRemind && (
              <Checkbox
                aria-label="Pick all"
                checked={allPicked}
                onCheckedChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.contactId)))}
              />
            )}
            <span className="flex-1">Customer</span>
            <span className="hidden w-48 md:block">Pay by</span>
            <span className="hidden w-40 md:block">Last reminder</span>
            <span className="w-28 text-end">Owes</span>
            {canRemind && <span className="w-22" />}
          </div>
          <ul aria-label="Customers who owe" className="divide-y">
            {rows.map((c) => (
              <Row
                key={c.contactId}
                customer={c}
                money={money}
                picked={picked.has(c.contactId)}
                onPick={canRemind ? () => toggle(c.contactId) : undefined}
                onRemind={canRemind ? () => remind.mutate([c.contactId]) : undefined}
                busy={remind.isPending}
              />
            ))}
          </ul>
        </div>
      )}

      {picked.size > 0 && (
        <div className="sticky bottom-5 z-20 mx-auto flex w-fit items-center gap-1.5 rounded-[10px] bg-foreground py-1.5 ps-3.5 pe-1.5 whitespace-nowrap text-background shadow-xl">
          <span className="me-2 font-medium">{picked.size} picked</span>
          <button
            type="button"
            disabled={remind.isPending}
            onClick={() => remind.mutate([...picked])}
            className="inline-flex h-7 items-center gap-1.25 rounded-md bg-primary px-2.5 font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Bell className="size-3" />
            Remind {picked.size}
          </button>
          <button
            type="button"
            onClick={() => setPicked(new Set())}
            className="h-7 rounded-md px-2.5 font-medium opacity-85 hover:bg-background/10"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  )
}

function Row({
  customer: c,
  money,
  picked,
  onPick,
  onRemind,
  busy,
}: {
  customer: OwingCustomer
  money: (n: number, currency?: string) => string
  picked: boolean
  onPick?: () => void
  onRemind?: () => void
  busy: boolean
}) {
  const late = c.lateDays !== null && c.lateDays > 0
  return (
    <li className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-accent/40 md:px-4.5">
      {onPick && <Checkbox aria-label={`Pick ${c.name}`} checked={picked} onCheckedChange={onPick} />}
      <Link
        to="/customers"
        search={{ segment: 'all', customer: c.contactId }}
        className="flex min-w-0 flex-1 flex-col gap-0.5 hover:underline-offset-2"
      >
        <span className="truncate font-medium text-foreground">{c.name}</span>
        <span className="truncate text-xs text-muted-foreground">{c.orders.map((n) => `#${n}`).join(', ')}</span>
      </Link>
      <span className="hidden w-48 items-center gap-1.5 md:flex">
        {c.payBy ? (
          <>
            <span
              className={cn(
                'rounded-full px-1.75 py-px text-[11.5px] font-medium',
                late ? 'bg-warning/12 text-warning-foreground' : 'bg-muted text-muted-foreground',
              )}
            >
              {late
                ? `Late ${c.lateDays} ${c.lateDays === 1 ? 'day' : 'days'}`
                : c.promised
                  ? `Promised ${day(c.payBy)}`
                  : day(c.payBy)}
            </span>
            {late && (
              <span className="text-xs text-muted-foreground">{format(new Date(`${c.payBy}T00:00`), 'd MMM')}</span>
            )}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">No day</span>
        )}
      </span>
      <span className="hidden w-40 text-xs text-muted-foreground md:block">
        {c.reminding
          ? 'Reminding now'
          : c.lastReminderAt
            ? `${formatDistanceToNowStrict(new Date(c.lastReminderAt), { addSuffix: true })} · ${c.reminders} sent`
            : 'Not yet'}
      </span>
      <span className={cn('w-28 text-end font-medium tabular-nums', late && 'text-warning-foreground')}>
        {money(c.owed, c.currency)}
      </span>
      {onRemind && (
        <Button
          size="sm"
          variant="ghost"
          className="w-22 text-muted-foreground"
          disabled={busy || c.reminding || !c.conversationId}
          onClick={onRemind}
        >
          <Bell data-icon="inline-start" />
          Remind
        </Button>
      )}
    </li>
  )
}
