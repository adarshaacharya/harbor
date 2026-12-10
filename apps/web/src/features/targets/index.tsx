import { formatMoney, type TargetItem, type TargetStep, targetBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Plus, Target } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { createTarget, draftTargetPlan, stopTarget, targetsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const STATE: Record<TargetItem['state'], { label: string; className: string }> = {
  'on-track': { label: 'On track', className: 'text-success' },
  behind: { label: 'Behind', className: 'text-warning-foreground' },
  hit: { label: 'Hit', className: 'text-success' },
  missed: { label: 'Missed', className: 'text-muted-foreground' },
  stopped: { label: 'Stopped', className: 'text-muted-foreground' },
}

const amount = (t: TargetItem, n: number) =>
  t.measure === 'sales'
    ? formatMoney(n, t.currency)
    : `${Math.round(n)} ${t.measure === 'orders' ? 'orders' : 'customers'}`

/**
 * Reports›Targets: a number the shop wants to reach by a date, and how far it got, counted from orders (Salesforce's
 * Marketing Goals, Shopify's targets). The bar's mark is where it should be by today at an even pace. Running ones
 * also show on Home.
 */
export function TargetsView({ selected }: { selected?: string }) {
  const { data: targets, isPending } = useQuery(targetsQuery)
  const canSet = useAbility().can('update', 'Workspace')
  const [adding, setAdding] = useState(false)
  const open = targets?.find((t) => t.id === selected) ?? targets?.[0]
  return (
    <div className="flex flex-col">
      {isPending && <Skeleton className="m-6 h-40 rounded-xl" />}
      {targets?.length === 0 && (
        <Empty className="mx-4 border md:mx-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Target />
            </EmptyMedia>
            <EmptyTitle>No targets yet</EmptyTitle>
            <EmptyDescription>Set one like “Rs 3,00,000 in Dashain sales”.</EmptyDescription>
          </EmptyHeader>
          {canSet && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" />
              New target
            </Button>
          )}
        </Empty>
      )}
      {targets && targets.length > 0 && open && (
        <div className="flex flex-col gap-6 px-4 md:flex-row md:px-6">
          <div className="flex flex-col gap-2 md:w-72 md:shrink-0">
            <ul aria-label="Targets" className="flex flex-col gap-1">
              {targets.map((t) => (
                <li key={t.id}>
                  <Link
                    to="/reports"
                    search={(s) => ({ ...s, view: 'targets', target: t.id })}
                    aria-current={t.id === open.id ? 'page' : undefined}
                    className={cn(
                      'flex flex-col gap-1.5 rounded-lg px-3 py-2.5 hover:bg-accent/70',
                      t.id === open.id && 'bg-accent',
                    )}
                  >
                    <span className="flex gap-2">
                      <span className="flex-1 truncate font-medium text-foreground">{t.name}</span>
                      <span className={cn('text-xs font-medium', STATE[t.state].className)}>
                        {STATE[t.state].label}
                      </span>
                    </span>
                    <Bar target={t} thin />
                    <span className="text-xs text-muted-foreground">
                      {amount(t, t.done)} of {amount(t, t.goal)}
                      {t.daysLeft > 0 && t.state !== 'stopped' ? ` · ${t.daysLeft} days left` : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {canSet && (
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setAdding(true)}>
                <Plus data-icon="inline-start" />
                New target
              </Button>
            )}
          </div>
          <TargetDetail target={open} canSet={canSet} />
        </div>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md">
          {adding && <TargetForm onDone={() => setAdding(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Running targets on Home, each a bar; opens Reports›Targets. Nothing when none are running. */
export function TargetsCard({ targets }: { targets: TargetItem[] }) {
  if (!targets.length) return null
  return (
    <section aria-labelledby="targets" className="flex flex-col gap-2">
      <h2 id="targets" className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        Targets
      </h2>
      <ul className="flex flex-col gap-1">
        {targets.map((t) => (
          <li key={t.id}>
            <Link
              to="/reports"
              search={{ view: 'targets', target: t.id }}
              className="flex flex-col gap-1.5 rounded-lg border px-3 py-2.5 hover:bg-accent/40"
            >
              <span className="flex gap-2">
                <span className="flex-1 truncate font-medium text-foreground">{t.name}</span>
                <span className={cn('text-xs font-medium', STATE[t.state].className)}>{STATE[t.state].label}</span>
              </span>
              <Bar target={t} thin />
              <span className="text-xs text-muted-foreground">
                {amount(t, t.done)} of {amount(t, t.goal)} · {t.daysLeft} {t.daysLeft === 1 ? 'day' : 'days'} left
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Progress, with a mark where it should be by today. */
function Bar({ target: t, thin }: { target: TargetItem; thin?: boolean }) {
  const pct = (n: number) => `${Math.min(100, (n / t.goal) * 100)}%`
  return (
    <div className={cn('relative rounded-full bg-muted', thin ? 'h-1' : 'h-2')}>
      <meter className="sr-only" aria-label={`${t.name} progress`} min={0} max={t.goal} value={t.done} />
      <span className="absolute inset-y-0 start-0 rounded-full bg-foreground" style={{ width: pct(t.done) }} />
      {t.state !== 'stopped' && t.expected < t.goal && (
        <span
          aria-hidden
          className={cn('absolute w-0.5 bg-muted-foreground', thin ? '-inset-y-0.5' : '-inset-y-1')}
          style={{ left: pct(t.expected) }}
        />
      )}
    </div>
  )
}

function TargetDetail({ target: t, canSet }: { target: TargetItem; canSet: boolean }) {
  const queryClient = useQueryClient()
  const stop = useMutation({
    mutationFn: () => stopTarget(t.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: targetsQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const gap = t.expected - t.done
  return (
    <section aria-label={t.name} className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-[17px] font-semibold tracking-[-0.01em] text-foreground">{t.name}</h2>
        {canSet && (t.state === 'on-track' || t.state === 'behind') && (
          <Button size="sm" variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>
            Stop
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-3 rounded-xl border p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tracking-[-0.02em] text-foreground tabular-nums">
            {amount(t, t.done)}
          </span>
          <span className="text-muted-foreground">
            of {amount(t, t.goal)} by {format(new Date(t.endsAt).getTime() - 1, 'd MMM')}
          </span>
          <span className="flex-1" />
          <span className={cn('font-medium', STATE[t.state].className)}>
            {t.state === 'behind' ? `Behind by ${amount(t, gap)}` : STATE[t.state].label}
          </span>
        </div>
        <Bar target={t} />
        {(t.state === 'on-track' || t.state === 'behind') && (
          <p className="text-xs text-muted-foreground">
            Expected by today: {amount(t, t.expected)} · {t.daysLeft} days left
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Counted from orders that weren’t cancelled, placed since you set it.
      </p>
      <TargetPlanView target={t} canSet={canSet} />
    </section>
  )
}

/** How a step is put to the assistant, which drafts it behind its usual approval card. */
const STEP_ASK: Record<TargetStep['kind'], string> = {
  broadcast: 'Draft a broadcast',
  post: 'Draft a post',
  code: 'Make a discount code',
  routine: 'Set up a routine',
  rule: 'Add a rule for the shop assistant',
}

/** The message a step opens the assistant with; the owner reads it and sends it. */
const stepDraft = (target: string, part: string, s: TargetStep) =>
  `${STEP_ASK[s.kind]} for my target "${target}" (${part}): ${s.what}`.slice(0, 500)

const STEP_KIND: Record<TargetStep['kind'], string> = {
  broadcast: 'Broadcast',
  post: 'Post',
  code: 'Code',
  routine: 'Routine',
  rule: 'Rule',
}

/** The agent's plan toward the target: parts with their share, why, and their steps. Drafts; nothing goes out. */
function TargetPlanView({ target: t, canSet }: { target: TargetItem; canSet: boolean }) {
  const queryClient = useQueryClient()
  const draft = useMutation({
    mutationFn: () => draftTargetPlan(t.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: targetsQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const running = t.state === 'on-track' || t.state === 'behind'
  return (
    <section aria-label="Plan" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-semibold text-foreground">The plan</h3>
        {canSet && running && (
          <Button
            size="sm"
            variant={t.plan ? 'ghost' : 'default'}
            disabled={draft.isPending}
            onClick={() => draft.mutate()}
          >
            {draft.isPending ? 'Planning…' : t.plan ? 'Plan again' : 'Draft a plan'}
          </Button>
        )}
      </div>
      {!t.plan && !draft.isPending && (
        <p className="text-muted-foreground">
          The agent looks at your sales, customers and stock and suggests how to get there.
        </p>
      )}
      {t.plan && (
        <ol className="flex flex-col overflow-hidden rounded-xl border">
          {t.plan.parts.map((part, i) => (
            <li key={part.title} className="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
              <div className="flex items-baseline gap-3">
                <span className="flex-1 font-medium text-foreground">
                  {i + 1} · {part.title}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{amount(t, part.share)}</span>
              </div>
              <p className="text-xs text-muted-foreground">{part.why}</p>
              <ul className="flex flex-col gap-1 border-s-2 ps-3">
                {part.steps.map((s) => (
                  <li key={`${s.kind}:${s.what}`} className="flex gap-3">
                    <span className="w-18 shrink-0 text-muted-foreground">{STEP_KIND[s.kind]}</span>
                    <span className="flex-1 text-foreground">{s.what}</span>
                    {canSet && running && (
                      <Link
                        to="/assistant"
                        search={{ draft: stepDraft(t.name, part.title, s) }}
                        className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                      >
                        Start
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {t.plan && (
        <p className="text-xs text-muted-foreground">
          A draft: nothing goes out from here. Start a step and the assistant drafts it for you to approve.
        </p>
      )}
    </section>
  )
}

const MEASURES = [
  { value: 'sales', label: 'Sales' },
  { value: 'orders', label: 'Orders' },
  { value: 'winback', label: 'Past buyers back (none for 90 days)' },
]

function TargetForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: createTarget,
    onSuccess: (made) => {
      toast.success(`Target set: ${made.name}`)
      void queryClient.invalidateQueries({ queryKey: targetsQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: '',
      measure: 'sales' as 'sales' | 'orders' | 'winback',
      goal: '' as number | '',
      endsOn: '',
    },
    validators: { onChange: targetBody },
    onSubmit: ({ value }) => save.mutateAsync({ ...value, goal: Number(value.goal) }),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">New target</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">
            {(f) => <f.TextField label="Name" maxLength={80} placeholder="Dashain sales" />}
          </form.AppField>
          <form.AppField name="measure">{(f) => <f.SelectField label="Count" options={MEASURES} />}</form.AppField>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="goal">
              {(f) => <f.TextField label="Target" type="number" min={1} placeholder="300000" />}
            </form.AppField>
            <form.AppField name="endsOn">{(f) => <f.TextField label="By" type="date" />}</form.AppField>
          </div>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">Set target</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
