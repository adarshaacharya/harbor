import type { AutopilotSettings, GoalItem } from '@omni/shared'
import { autopilotSettingsBody, formatMoney } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { BellRing, CreditCard, HeartHandshake, PackageCheck, Star, Target, Truck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { autopilotQuery, goalStatsQuery, goalsQuery, saveAutopilot, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { GOAL_KIND_LABEL, GOAL_STATUS_LABEL, nextStep } from './labels'

const KIND_ICON = {
  collect_payment: CreditCard,
  restock_notice: PackageCheck,
  custom: Target,
  confirm_cod: Truck,
  win_back: HeartHandshake,
  after_delivery: Star,
} as const

const STATUS_TONE: Record<GoalItem['status'], 'ai' | 'success' | 'danger' | 'muted'> = {
  active: 'ai',
  done: 'success',
  failed: 'danger',
  cancelled: 'muted',
}

/** Headline numbers for the goals the AI follows up. */
export function GoalStats() {
  const { data: stats } = useQuery(goalStatsQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const strip: Stat[] = [
    { label: 'Working on now', value: stats?.active ?? 0, hint: 'Goals the AI is following up' },
    { label: 'Reached', value: stats?.done ?? 0, hint: 'Last 30 days' },
    { label: 'Needed a teammate', value: stats?.failed ?? 0, hint: 'Last 30 days, you were notified' },
    {
      label: 'Paid after reminders',
      value: formatMoney(stats?.paid ?? 0, workspace?.currency ?? 'USD'),
      hint: 'Orders the AI chased until paid',
      phoneHint: 'Paid',
    },
  ]
  return <StatStrip stats={strip} className="mx-0 mt-0 md:mx-0" />
}

/** Goals: what the AI is following up with customers over hours and days. */
export function Goals({ onOpen }: { onOpen: (goalId: string) => void }) {
  const [tab, setTab] = useState<'active' | 'ended'>('active')
  const { data: goals = [], isPending } = useQuery(goalsQuery({ status: tab }))

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Follow-ups with customers</h2>
        <ViewTabs
          label="Goals"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'active', label: 'Active' },
            { value: 'ended', label: 'Finished' },
          ]}
        />
      </div>
      {isPending && <Skeleton className="h-40 rounded-[10px]" />}
      {!isPending && goals.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
            <Target className="size-5" />
          </span>
          <span className="font-medium text-foreground">
            {tab === 'active' ? 'Nothing to chase right now' : 'No finished goals yet'}
          </span>
          <span className="max-w-96 text-pretty text-muted-foreground">
            Goals start on their own from the goal rules, when the AI promises a customer something, or when a teammate
            uses “Give the AI a goal” in a chat.
          </span>
        </div>
      )}
      {goals.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-[12px] border">
          {goals.map((goal) => {
            const Icon = KIND_ICON[goal.kind]
            return (
              <li key={goal.id}>
                <button
                  type="button"
                  onClick={() => onOpen(goal.id)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-accent/60"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-ai-soft text-ai">
                    <Icon className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium text-foreground">{goal.objective}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {goal.contactName ?? 'Customer'} · {GOAL_KIND_LABEL[goal.kind]} · {nextStep(goal)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={STATUS_TONE[goal.status]}>{GOAL_STATUS_LABEL[goal.status]}</Badge>
                    <span className="text-[11px] text-faint-foreground">
                      {formatDistanceToNowStrict(new Date(goal.completedAt ?? goal.createdAt), { addSuffix: true })}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

const rulesForm = z.object({
  collectPayment: z.object({
    enabled: z.boolean(),
    firstAfterHours: z.string().transform(Number).pipe(z.number().min(0.5, 'At least half an hour').max(72)),
    gapHours: z.string().transform(Number).pipe(z.number().min(1).max(72)),
    maxReminders: z.string().transform(Number).pipe(z.number().int().min(1).max(5)),
  }),
  restockNotice: autopilotSettingsBody.shape.restockNotice,
  codCheck: autopilotSettingsBody.shape.codCheck,
  winBack: z.object({
    enabled: z.boolean(),
    silentHours: z.string().transform(Number).pipe(z.number().min(2).max(72)),
  }),
  afterDelivery: z.object({
    enabled: z.boolean(),
    afterDays: z.string().transform(Number).pipe(z.number().int().min(1).max(30)),
  }),
  quietHours: autopilotSettingsBody.shape.quietHours,
})

const asForm = (s: AutopilotSettings) => ({
  collectPayment: {
    enabled: s.collectPayment.enabled,
    firstAfterHours: String(s.collectPayment.firstAfterHours),
    gapHours: String(s.collectPayment.gapHours),
    maxReminders: String(s.collectPayment.maxReminders),
  },
  restockNotice: s.restockNotice,
  codCheck: s.codCheck,
  winBack: { enabled: s.winBack.enabled, silentHours: String(s.winBack.silentHours) },
  afterDelivery: { enabled: s.afterDelivery.enabled, afterDays: String(s.afterDelivery.afterDays) },
  quietHours: s.quietHours,
})

/** The rules that start goals on their own, and the limits every goal keeps to. */
export function GoalRulesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useQuery(autopilotQuery)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-[13px] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Goal rules</DialogTitle>
          <DialogDescription>
            What the AI follows up with customers on its own. Every goal keeps to these limits.
          </DialogDescription>
        </DialogHeader>
        {data ? (
          <RulesForm settings={data} onDone={() => onOpenChange(false)} />
        ) : (
          <Skeleton className="h-96 rounded-[12px]" />
        )}
      </DialogContent>
    </Dialog>
  )
}

function RulesForm({ settings, onDone }: { settings: AutopilotSettings; onDone: () => void }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const save = useMutation({
    mutationFn: saveAutopilot,
    onSuccess: (saved) => {
      queryClient.setQueryData(autopilotQuery.queryKey, saved)
      form.reset(asForm(saved))
      toast.success('Goal rules saved')
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: asForm(settings),
    validators: { onChange: rulesForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        collectPayment: {
          enabled: value.collectPayment.enabled,
          firstAfterHours: Number(value.collectPayment.firstAfterHours),
          gapHours: Number(value.collectPayment.gapHours),
          maxReminders: Number(value.collectPayment.maxReminders),
        },
        restockNotice: value.restockNotice,
        codCheck: value.codCheck,
        winBack: { enabled: value.winBack.enabled, silentHours: Number(value.winBack.silentHours) },
        afterDelivery: { enabled: value.afterDelivery.enabled, afterDays: Number(value.afterDelivery.afterDays) },
        quietHours: value.quietHours,
      }),
  })
  const dirty = useStore(form.store, (s) => s.isDirty)
  const paymentsOn = useStore(form.store, (s) => s.values.collectPayment.enabled)
  const winBackOn = useStore(form.store, (s) => s.values.winBack.enabled)
  const afterDeliveryOn = useStore(form.store, (s) => s.values.afterDelivery.enabled)

  const numberField = (
    name:
      | 'collectPayment.firstAfterHours'
      | 'collectPayment.gapHours'
      | 'collectPayment.maxReminders'
      | 'winBack.silentHours'
      | 'afterDelivery.afterDays',
    label: string,
    suffix: string,
    on = paymentsOn,
  ) => (
    <form.Field name={name}>
      {(field) => (
        <Field data-invalid={!field.state.meta.isValid}>
          <FieldLabel htmlFor={field.name} className="text-xs font-normal text-muted-foreground">
            {label}
          </FieldLabel>
          <div className="flex items-center gap-1.5">
            <Input
              id={field.name}
              inputMode="decimal"
              value={field.state.value}
              disabled={!canEdit || !on}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              aria-invalid={!field.state.meta.isValid}
              className="h-8 w-16"
            />
            <span className="text-xs text-muted-foreground">{suffix}</span>
          </div>
        </Field>
      )}
    </form.Field>
  )

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <FieldGroup className="gap-5">
          <div className="flex flex-col gap-3">
            <form.AppField name="collectPayment.enabled">
              {(field) => (
                <field.SwitchField
                  label="Chase unpaid online orders"
                  description="Reminds customers who chose online payment, with the payment link. Stops when they pay, choose cash on delivery or cancel."
                  disabled={!canEdit}
                />
              )}
            </form.AppField>
            <div className={cn('grid grid-cols-3 gap-2 ps-0.5', !paymentsOn && 'opacity-50')}>
              {numberField('collectPayment.firstAfterHours', 'First after', 'hours')}
              {numberField('collectPayment.gapHours', 'Then every', 'hours')}
              {numberField('collectPayment.maxReminders', 'At most', 'times')}
            </div>
          </div>
          <form.AppField name="restockNotice.enabled">
            {(field) => (
              <field.SwitchField
                label="Back-in-stock alerts"
                description="When a customer wants something sold out, the AI messages them as soon as it is restocked."
                disabled={!canEdit}
              />
            )}
          </form.AppField>
          <form.AppField name="codCheck.enabled">
            {(field) => (
              <field.SwitchField
                label="Check cash-on-delivery orders"
                description="Before a confirmed cash-on-delivery order goes out, the AI confirms the address, phone and a good time. If they want to cancel, you are told."
                disabled={!canEdit}
              />
            )}
          </form.AppField>
          <div className="flex flex-col gap-3">
            <form.AppField name="winBack.enabled">
              {(field) => (
                <field.SwitchField
                  label="Win back quiet leads"
                  description="One friendly nudge to someone who chatted but never ordered and went quiet. Never again for 30 days."
                  disabled={!canEdit}
                />
              )}
            </form.AppField>
            <div className={cn('ps-0.5', !winBackOn && 'opacity-50')}>
              {numberField('winBack.silentHours', 'After quiet for', 'hours', winBackOn)}
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <form.AppField name="afterDelivery.enabled">
              {(field) => (
                <field.SwitchField
                  label="Follow up after delivery"
                  description="Asks how the order went, invites a review or photo, and mentions what goes with it."
                  disabled={!canEdit}
                />
              )}
            </form.AppField>
            <div className={cn('ps-0.5', !afterDeliveryOn && 'opacity-50')}>
              {numberField('afterDelivery.afterDays', 'Days after it went out', 'days', afterDeliveryOn)}
            </div>
          </div>
          <Field>
            <FieldLabel className="flex items-center gap-1.5">
              <BellRing className="size-3.5 text-muted-foreground" />
              Quiet hours
            </FieldLabel>
            <div className="flex items-center gap-2">
              {(['from', 'to'] as const).map((end, i) => (
                <form.Field key={end} name={`quietHours.${end}`}>
                  {(field) => (
                    <>
                      {i === 1 && <span className="text-muted-foreground">to</span>}
                      <Input
                        type="time"
                        aria-label={end === 'from' ? 'Quiet from' : 'Quiet until'}
                        value={field.state.value}
                        disabled={!canEdit}
                        onChange={(e) => field.handleChange(e.target.value)}
                        className="h-8 w-28"
                      />
                    </>
                  )}
                </form.Field>
              ))}
            </div>
            <FieldDescription>
              No goal messages in these hours, in your shop’s time zone (
              <Link to="/settings/shop" className="underline underline-offset-2">
                change
              </Link>
              ). Replies to customers who write are not affected.
            </FieldDescription>
          </Field>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {canEdit ? 'Cancel' : 'Close'}
          </Button>
          {canEdit && <form.SubmitButton disabled={!dirty}>Save rules</form.SubmitButton>}
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
