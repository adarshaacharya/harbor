import {
  CUSTOMER_EVENTS,
  describeTrigger,
  FOLLOW_UP_CONDITIONS,
  FOLLOW_UP_STOPS,
  type JobDraftItem,
  ROUTINE_CHANNEL_WORDS,
  ROUTINE_EVENTS,
  ROUTINE_EVERY_HOURS,
  ROUTINE_TOOLSETS,
  type RoutineBody,
  type RoutineEvent,
  type RoutineFollowUp,
  type RoutineItem,
  type RoutineTemplate,
  type RoutineTrigger,
  routineBody,
  routineFollowUpSchema,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Bot, CalendarClock, ChevronDown, Flag, Hourglass, MessageCircle, Repeat, Zap } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useAgents } from '@/features/agents/use-agents'
import { TimezonePicker } from '@/features/settings/shop/timezone-picker'
import { createRoutine, draftJob, templatesQuery, updateRoutine, workspaceQuery } from '@/lib/api'
import { fetchAuthConfig } from '@/lib/auth-client'
import { cn } from '@/lib/utils'

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const number = z.string().regex(/^\d+(\.\d+)?$/, 'Enter a number')

const RANGE: Record<string, string> = {
  firstAfter: 'Up to 30 days',
  gapHours: '1 to 168 hours',
  maxMessages: '1 to 5',
  giveUpAfterDays: '1 to 60 days',
  cooldownDays: '0 to 365 days',
}

const formSchema = z
  .object({
    name: z.string().trim().min(1, 'Give it a name').max(80),
    instructions: z.string().trim().min(10, 'Say what the AI should do').max(4000),
    kind: z.enum(['report', 'follow_up']),
    when: z.enum(['daily', 'weekly', 'hourly', 'once', 'event']),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time'),
    /** For "Once": the day it runs, YYYY-MM-DD. */
    date: z.string(),
    /** Empty means the shop's time zone. */
    timezone: z.string(),
    days: z.array(z.number()),
    hours: z.string(),
    event: z.string(),
    toolsets: z.array(z.string()),
    agentKey: z.string(),
    notify: z.enum(['always', 'needed', 'never']),
    channels: z.array(z.enum(['inbox', 'telegram', 'email'])),
    firstAfter: number,
    firstUnit: z.enum(['hours', 'days']),
    gapHours: number,
    maxMessages: number,
    giveUpAfterDays: number,
    cooldownDays: number,
    /** An approved WhatsApp template for chats past the 24-hour window; 'none' when there's none. */
    template: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.when === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) {
      ctx.addIssue({ code: 'custom', path: ['date'], message: 'Pick a day' })
    }
    if (v.kind !== 'follow_up') return
    const checked = routineFollowUpSchema.safeParse(followUpOf(v))
    for (const issue of checked.success ? [] : checked.error.issues) {
      const field = issue.path[0] === 'firstAfterHours' ? 'firstAfter' : String(issue.path[0])
      ctx.addIssue({ code: 'custom', path: [field], message: RANGE[field] ?? issue.message })
    }
  })
type FormValues = z.infer<typeof formSchema>

const DEFAULT_FOLLOW_UP: RoutineFollowUp = {
  firstAfterHours: 3,
  gapHours: 20,
  maxMessages: 2,
  giveUpAfterDays: 3,
  onlyIf: [],
  stopWhen: [],
  cooldownDays: 0,
}

export function toForm(source?: RoutineItem | RoutineTemplate): FormValues {
  const t = source?.trigger
  const f = source?.followUp ?? DEFAULT_FOLLOW_UP
  const inDays = f.firstAfterHours >= 24 && f.firstAfterHours % 24 === 0
  return {
    name: source?.name ?? '',
    instructions: source?.followUp
      ? withOldChoices(source.instructions, source.followUp)
      : (source?.instructions ?? ''),
    kind: source?.followUp ? 'follow_up' : 'report',
    when: t?.type ?? 'daily',
    time: t && 'time' in t ? t.time : t?.type === 'once' ? (t.at.split('T')[1] ?? '09:00') : '09:00',
    date: t?.type === 'once' ? (t.at.split('T')[0] ?? '') : tomorrow(),
    timezone: (t && 'timezone' in t && t.timezone) || '',
    days: t?.type === 'weekly' ? t.days : [1, 2, 3, 4, 5],
    hours: t?.type === 'hourly' ? String(t.hours) : '3',
    event: t?.type === 'event' ? t.event : 'order.placed',
    toolsets: source?.toolsets ?? ['shop'],
    agentKey: (source && 'agentKey' in source && source.agentKey) || 'assistant',
    notify: source?.notify ?? 'needed',
    channels: source?.channels ?? ['inbox'],
    firstAfter: String(inDays ? f.firstAfterHours / 24 : f.firstAfterHours),
    firstUnit: inDays ? 'days' : 'hours',
    gapHours: String(f.gapHours),
    maxMessages: String(f.maxMessages),
    giveUpAfterDays: String(f.giveUpAfterDays),
    cooldownDays: String(f.cooldownDays),
    template: f.template ?? 'none',
  }
}

/**
 * Jobs saved with the old "Only if" / "Done when" choices: those become sentences in the goal, so editing one
 * keeps what it did, now in words the AI reads.
 */
function withOldChoices(instructions: string, f: RoutineFollowUp) {
  const only = f.onlyIf.map((c) => FOLLOW_UP_CONDITIONS[c]?.label.toLowerCase()).filter(Boolean)
  const stops = f.stopWhen.map((c) => FOLLOW_UP_STOPS[c]?.label.toLowerCase()).filter(Boolean)
  return [
    instructions.trim(),
    only.length ? `Only if ${only.join(' and ')}.` : '',
    stops.length ? `Stop when ${stops.join(' or ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function triggerOf(v: FormValues): RoutineTrigger {
  if (v.kind === 'follow_up' || v.when === 'event') return { type: 'event', event: v.event as RoutineEvent }
  const zone = v.timezone ? { timezone: v.timezone } : {}
  if (v.when === 'weekly') return { type: 'weekly', time: v.time, days: v.days, ...zone }
  if (v.when === 'hourly') return { type: 'hourly', hours: Number(v.hours) as (typeof ROUTINE_EVERY_HOURS)[number] }
  if (v.when === 'once') return { type: 'once', at: `${v.date}T${v.time}`, ...zone }
  return { type: 'daily', time: v.time, ...zone }
}

function followUpOf(v: FormValues): RoutineFollowUp {
  return {
    firstAfterHours: Number(v.firstAfter) * (v.firstUnit === 'days' ? 24 : 1),
    gapHours: Number(v.gapHours),
    maxMessages: Number(v.maxMessages),
    giveUpAfterDays: Number(v.giveUpAfterDays),
    cooldownDays: Number(v.cooldownDays),
    template: v.template === 'none' ? null : v.template,
    // When it applies and when to stop are the goal's own words now; the AI judges them each time.
    onlyIf: [],
    stopWhen: [],
  }
}

/** A toggle pill, for picking any number of options. */
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'h-7 rounded-full border px-3 text-xs font-medium transition-colors',
        on
          ? 'border-foreground/20 bg-muted text-foreground'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/** Toggle pills over a list of keys. */
export function Chips<K extends string>({
  options,
  value,
  onChange,
}: {
  options: [K, string][]
  value: K[]
  onChange: (value: K[]) => void
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([key, label]) => (
        <Chip
          key={key}
          on={value.includes(key)}
          onClick={() => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key])}
        >
          {label}
        </Chip>
      ))}
    </div>
  )
}

/** One numbered part of the form. */
function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex gap-3">
      <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground tabular-nums">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 className="font-medium text-foreground">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {children}
      </div>
    </section>
  )
}

/** How hard a follow-up tries. The AI picks when to message within these limits. */
const PACES = {
  gentle: { label: 'Gentle', firstAfter: '6', gapHours: '24', maxMessages: '1', giveUpAfterDays: '2' },
  standard: { label: 'Standard', firstAfter: '3', gapHours: '20', maxMessages: '2', giveUpAfterDays: '3' },
  persistent: { label: 'Persistent', firstAfter: '2', gapHours: '12', maxMessages: '4', giveUpAfterDays: '7' },
} as const
type Pace = keyof typeof PACES | 'custom'

const paceOf = (v: FormValues): Pace =>
  (Object.keys(PACES) as (keyof typeof PACES)[]).find((key) => {
    const p = PACES[key]
    return (
      v.firstUnit === 'hours' &&
      v.firstAfter === p.firstAfter &&
      v.gapHours === p.gapHours &&
      v.maxMessages === p.maxMessages &&
      v.giveUpAfterDays === p.giveUpAfterDays
    )
  }) ?? 'custom'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const after = (v: FormValues) => plural(Number(v.firstAfter) || 0, v.firstUnit === 'days' ? 'day' : 'hour')

/** The automation as a timeline that follows the form as you fill it in: what starts it, what the AI does, what ends it. */
export function Preview({ v, zone }: { v: FormValues; zone: string }) {
  const { nameOf } = useAgents()
  const followUp = v.kind === 'follow_up'
  const event = ROUTINE_EVENTS[v.event as RoutineEvent] ?? ''
  const steps: { icon: typeof Bot; title: string; detail?: string; ai?: boolean }[] = followUp
    ? [
        { icon: Zap, title: event },
        {
          icon: Hourglass,
          title: v.event === 'restock.requested' ? 'Waits until it’s back in stock' : `Waits ${after(v)}`,
        },
        {
          icon: Bot,
          ai: true,
          title: 'The AI reads the chat and decides',
          detail: `Message now, wait, or call it done. Up to ${plural(Number(v.maxMessages) || 0, 'message')}, at least ${plural(Number(v.gapHours) || 0, 'hour')} apart.`,
        },
        {
          icon: Flag,
          title: 'Stops when the AI sees it’s done',
          detail: 'Or right away if the order is cancelled, or paid when it was about payment.',
        },
        {
          icon: Bell,
          title: `Gives up after ${plural(Number(v.giveUpAfterDays) || 0, 'day')}`,
          detail: v.notify === 'never' ? 'And just ends.' : 'And tells you, so a teammate can step in.',
        },
      ]
    : [
        {
          icon: v.when === 'event' ? Zap : v.when === 'hourly' ? Repeat : CalendarClock,
          title:
            v.when === 'event'
              ? event
              : describeTrigger(triggerOf(v)) +
                (v.when !== 'hourly' && !v.timezone ? ` (${zone.split('/').pop()?.replaceAll('_', ' ')} time)` : ''),
        },
        {
          icon: Bot,
          ai: true,
          title: v.agentKey === 'assistant' ? 'The AI does the job' : `${nameOf(v.agentKey)} does the job`,
          detail: v.toolsets.length
            ? v.toolsets.map((t) => ROUTINE_TOOLSETS[t as keyof typeof ROUTINE_TOOLSETS]).join(' · ')
            : 'Without any tools, from what it already knows.',
        },
        {
          icon: Bell,
          title:
            v.notify === 'never'
              ? 'Keeps the report in its history'
              : `Tells you ${v.notify === 'always' ? 'every time' : 'only when something needs you'}`,
          detail:
            v.notify === 'never'
              ? undefined
              : `In ${v.channels.map((c) => ROUTINE_CHANNEL_WORDS[c]).join(' and ') || 'nowhere yet'}.`,
        },
      ]

  return (
    <aside className="flex h-fit flex-col gap-4 rounded-[12px] bg-muted/40 p-4 md:sticky md:top-0">
      <span className="text-xs font-medium text-muted-foreground">How it runs</span>
      <ol className="flex flex-col">
        {steps.map((step, i) => (
          <li key={step.title} className="relative flex gap-3 pb-4 last:pb-0">
            {i < steps.length - 1 && <span className="absolute start-3 top-7 bottom-1 w-px bg-border" aria-hidden />}
            <span
              className={cn(
                'relative flex size-6 shrink-0 items-center justify-center rounded-full border bg-background',
                step.ai && 'bg-muted text-foreground',
              )}
            >
              <step.icon className="size-3.5" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 pt-0.5">
              <span className="text-[13px] font-medium text-pretty text-foreground">{step.title || '…'}</span>
              {step.detail && <span className="text-xs text-pretty text-muted-foreground">{step.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="border-t pt-3 text-xs text-pretty text-muted-foreground">
        {followUp
          ? 'Skips quiet hours and customers who opted out. A teammate who takes over the chat pauses it.'
          : 'Owners and admins hear about it. Telegram needs the shop’s bot in Settings → Telegram.'}
      </p>
    </aside>
  )
}

/**
 * The automation editor: a report for you (when it runs, what it does, what it may use, when it tells you) or a
 * follow-up with customers (what starts it, the goal, what ends it, how hard to try), with a live timeline of how
 * it will run. The type is chosen once: editing, or starting from a template, keeps it.
 */
export function RoutineForm({
  routine,
  template,
  agent,
  mode: asked,
  onDone,
  onCancel,
  inDialog = false,
}: {
  routine?: RoutineItem
  template?: RoutineTemplate
  /** A new job started from an agent's page: done by that agent. */
  agent?: string
  /**
   * timed: a routine (on a schedule). event: an agent reacting when something happens, made from its
   * Triggers tab; the sales agent's events message customers. An existing job keeps what it is.
   */
  mode?: 'timed' | 'event'
  /** After saving, with what was saved. */
  onDone: (saved: RoutineItem) => void
  /** Leaves a new one without saving; an existing one discards its changes in place instead. */
  onCancel?: () => void
  /** Shown in a dialog (editing), not on its own page: the save bar fits the dialog's edges. */
  inDialog?: boolean
}) {
  const source = routine ?? template
  const builtIn = Boolean(source?.builtIn)
  const { data: canEmail = false } = useQuery({
    queryKey: ['auth-config'],
    queryFn: fetchAuthConfig,
    select: (c) => c.email,
  })
  const mode = source ? (source.followUp || source.trigger.type === 'event' ? 'event' : 'timed') : (asked ?? 'timed')
  const queryClient = useQueryClient()
  const shopZone = useQuery(workspaceQuery).data?.timezone ?? 'UTC'
  const approved = (useQuery(templatesQuery).data?.items ?? []).filter((t) => t.status === 'APPROVED')
  // Agents that can run jobs: the operations agent and any the owner made.
  const { agents, nameOf } = useAgents()
  const jobAgents = agents.filter((a) => a.kind === 'owner')
  const [more, setMore] = useState(false)
  const save = useMutation({
    mutationFn: (body: RoutineBody) =>
      routine ? updateRoutine(routine.id, body) : createRoutine({ ...body, templateKey: template?.key }),
    onSuccess: (saved) => {
      toast.success(routine ? 'Saved' : `“${saved.name}” is on`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      if (routine) form.reset(toForm(saved))
      onDone(saved)
    },
  })
  const form = useAppForm({
    defaultValues: {
      ...toForm(routine ?? template),
      ...(!routine && agent && agent !== 'sales' ? { agentKey: agent } : {}),
      ...(!routine && !template && mode === 'event'
        ? { when: 'event' as const, kind: agent === 'sales' ? ('follow_up' as const) : ('report' as const) }
        : {}),
    },
    validators: { onChange: formSchema },
    onSubmit: ({ value }) => {
      const followUp = value.kind === 'follow_up'
      return save.mutateAsync(
        routineBody.parse({
          name: value.name,
          instructions: value.instructions,
          trigger: triggerOf(value),
          followUp: followUp ? followUpOf(value) : null,
          toolsets: followUp ? [] : value.toolsets,
          agentKey: value.agentKey,
          notify: followUp && value.notify === 'always' ? 'needed' : value.notify,
          channels: followUp ? ['inbox'] : value.channels,
          enabled: routine?.enabled ?? true,
        }),
      )
    },
  })
  const values = useStore(form.store, (s) => s.values)
  // Changed from what was saved (not just touched), so Save shows only when there is something to save.
  const dirty = useStore(form.store, (s) => !s.isDefaultValue)
  const { kind, when, event } = values
  const followUp = kind === 'follow_up'
  // Kind and trigger are set by where it was made: Routines (timed) or an agent's events.
  const kindLocked = true
  const pace = paceOf(values)

  const numberField = (
    name: 'firstAfter' | 'gapHours' | 'maxMessages' | 'giveUpAfterDays' | 'cooldownDays',
    label: string,
    suffix: ReactNode,
  ) => (
    <form.Field name={name}>
      {(field) => (
        <Field data-invalid={!field.state.meta.isValid} className="gap-1">
          <FieldLabel htmlFor={`routine-${name}`} className="text-xs font-normal text-muted-foreground">
            {label}
          </FieldLabel>
          <div className="flex items-center gap-1.5">
            <Input
              id={`routine-${name}`}
              inputMode="decimal"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              aria-invalid={!field.state.meta.isValid}
              className="h-8 w-14"
            />
            {typeof suffix === 'string' ? <span className="text-xs text-muted-foreground">{suffix}</span> : suffix}
          </div>
          {!field.state.meta.isValid && (
            <span className="text-xs text-destructive">
              {String((field.state.meta.errors[0] as { message?: string } | undefined)?.message ?? '')}
            </span>
          )}
        </Field>
      )}
    </form.Field>
  )

  const kinds = [
    {
      value: 'report' as const,
      icon: Bell,
      title: 'Report to me',
      hint: 'A summary or alert, in the bell or Telegram',
    },
    {
      value: 'follow_up' as const,
      icon: MessageCircle,
      title: 'Message customers',
      hint: 'The AI works toward a goal in each customer’s chat',
    },
  ]

  return (
    <form.AppForm>
      <form
        onSubmit={submitWith(form)}
        noValidate
        className={cn('flex flex-col gap-5', inDialog && 'min-h-0 flex-1 gap-0')}
      >
        {/* In a dialog only this part scrolls; the title above and the save bar below stay put. */}
        <div
          className={cn(
            'grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]',
            inDialog && 'min-h-0 overflow-y-auto px-6 pb-6',
          )}
        >
          <div className="flex min-w-0 flex-col gap-6">
            {!routine && !template && mode === 'timed' && (
              <DescribeIt
                onDraft={(d) => {
                  form.setFieldValue('name', d.name)
                  form.setFieldValue('instructions', d.instructions)
                  form.setFieldValue('when', d.when)
                  form.setFieldValue('time', d.time)
                  if (d.when === 'once' && d.date) form.setFieldValue('date', d.date)
                  if (d.days.length) form.setFieldValue('days', d.days)
                  form.setFieldValue('hours', String(d.hours))
                  form.setFieldValue('toolsets', d.toolsets)
                  form.setFieldValue('notify', d.notify)
                }}
              />
            )}
            {/* The agent comes first: the routine wakes it, and it does the job. */}
            <div className={cn('grid gap-4', !builtIn && 'sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]')}>
              {mode === 'event' ? (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-foreground">Agent</span>
                  <span className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-muted-foreground">
                    {nameOf(followUp ? 'sales' : values.agentKey)}
                  </span>
                </div>
              ) : followUp ? (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-foreground">Agent</span>
                  <span className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-muted-foreground">
                    {nameOf('sales')}
                  </span>
                </div>
              ) : builtIn ? null : (
                <form.AppField name="agentKey">
                  {(field) => (
                    <field.SelectField label="Agent" options={jobAgents.map((a) => ({ value: a.id, label: a.name }))} />
                  )}
                </form.AppField>
              )}
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    label="Name"
                    placeholder={followUp ? 'Chase unpaid orders' : 'Slow sellers'}
                    maxLength={80}
                  />
                )}
              </form.AppField>
            </div>

            {kindLocked ? (
              followUp && (
                <p className="-mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <MessageCircle className="size-3.5" />
                  Messages customers
                </p>
              )
            ) : (
              <form.Field name="kind">
                {(field) => (
                  <div role="radiogroup" aria-label="What it does" className="grid gap-2 sm:grid-cols-2">
                    {kinds.map((k) => {
                      const on = field.state.value === k.value
                      return (
                        // biome-ignore lint/a11y/useSemanticElements: a card-style choice
                        <button
                          key={k.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => {
                            field.handleChange(k.value)
                            // A follow-up starts on something a customer did.
                            if (k.value === 'follow_up' && !(CUSTOMER_EVENTS as readonly string[]).includes(event)) {
                              form.setFieldValue('event', 'order.placed')
                            }
                          }}
                          className={cn(
                            'flex items-start gap-3 rounded-[10px] border p-3 text-start transition-colors',
                            on ? 'border-foreground/25 bg-muted/60' : 'hover:bg-accent/60',
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-8 shrink-0 items-center justify-center rounded-[8px]',
                              on ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <k.icon className="size-4" />
                          </span>
                          <span className="flex flex-col gap-0.5">
                            <span className="font-medium text-foreground">{k.title}</span>
                            <span className="text-xs text-muted-foreground">{k.hint}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </form.Field>
            )}

            {followUp ? (
              <>
                <Step n={1} title="Starts when">
                  <form.AppField name="event">
                    {(field) => (
                      <field.SelectField
                        label="Event"
                        className="[&>label]:sr-only"
                        options={CUSTOMER_EVENTS.map((value) => ({ value, label: ROUTINE_EVENTS[value] }))}
                      />
                    )}
                  </form.AppField>
                </Step>

                <Step n={2} title="The goal" hint="In your words: what to do, when it applies and when to stop.">
                  <form.AppField name="instructions">
                    {(field) => (
                      <>
                        <field.MarkdownField
                          label="Goal"
                          className="[&>label]:sr-only"
                          minRows={4}
                          placeholder="Only for cash on delivery orders: remind {customer} kindly to keep the cash ready for {order}. Stop once it’s paid or sent."
                        />
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          Insert
                          {['{customer}', '{order}', '{product}'].map((token) => (
                            <button
                              key={token}
                              type="button"
                              onClick={() => field.handleChange(`${field.state.value.trimEnd()} ${token}`.trimStart())}
                              className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent"
                            >
                              {token}
                            </button>
                          ))}
                        </span>
                      </>
                    )}
                  </form.AppField>
                </Step>

                <Step n={3} title="How hard to try" hint="The AI picks the moment; these are its limits.">
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(PACES) as (keyof typeof PACES)[]).map((key) => (
                      <Chip
                        key={key}
                        on={pace === key}
                        onClick={() => {
                          const p = PACES[key]
                          form.setFieldValue('firstUnit', 'hours')
                          form.setFieldValue('firstAfter', p.firstAfter)
                          form.setFieldValue('gapHours', p.gapHours)
                          form.setFieldValue('maxMessages', p.maxMessages)
                          form.setFieldValue('giveUpAfterDays', p.giveUpAfterDays)
                        }}
                      >
                        {PACES[key].label}
                      </Chip>
                    ))}
                    <Chip on={pace === 'custom'} onClick={() => setMore(true)}>
                      Custom
                    </Chip>
                  </div>
                  <div className="grid grid-cols-2 gap-3 rounded-[10px] border p-3 sm:grid-cols-4">
                    {event === 'restock.requested' ? (
                      <Field className="gap-1">
                        <span className="text-xs text-muted-foreground">First message</span>
                        <span className="flex h-8 items-center text-xs">When it’s back</span>
                      </Field>
                    ) : (
                      numberField(
                        'firstAfter',
                        'First after',
                        <form.Field name="firstUnit">
                          {(field) => (
                            <select
                              aria-label="Hours or days"
                              value={field.state.value}
                              onChange={(e) => field.handleChange(e.target.value as 'hours' | 'days')}
                              className="h-8 rounded-md border bg-transparent px-1.5 text-xs text-muted-foreground"
                            >
                              <option value="hours">hours</option>
                              <option value="days">days</option>
                            </select>
                          )}
                        </form.Field>,
                      )
                    )}
                    {numberField('maxMessages', 'Up to', 'messages')}
                    {numberField('gapHours', 'At least', 'h apart')}
                    {numberField('giveUpAfterDays', 'Give up after', 'days')}
                  </div>
                </Step>

                <Collapsible open={more} onOpenChange={setMore} className="group/more">
                  <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                    <ChevronDown className="size-3.5 transition-transform group-data-[state=open]/more:rotate-180" />
                    More options
                  </CollapsibleTrigger>
                  <CollapsibleContent className="CollapsibleContent">
                    <div className="grid gap-3 pt-3 sm:grid-cols-2">
                      {numberField('cooldownDays', 'Not again for the same customer for', 'days (0: no limit)')}
                      <form.AppField name="template">
                        {(field) => (
                          <field.SelectField
                            label="After 24 hours on WhatsApp, send"
                            options={[
                              {
                                value: 'none',
                                label: approved.length ? 'Nothing (tell me instead)' : 'No approved templates yet',
                              },
                              ...approved.map((t) => ({ value: t.id, label: `${t.name} (${t.language})` })),
                            ]}
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="notify">
                        {(field) => (
                          <field.SelectField
                            label="When it gives up"
                            options={[
                              { value: 'needed', label: 'Tell me' },
                              { value: 'never', label: 'Just end it' },
                            ]}
                          />
                        )}
                      </form.AppField>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </>
            ) : (
              <>
                <Step n={1} title={mode === 'event' ? 'When this happens' : 'When it runs'}>
                  <form.Field name="when">
                    {(field) =>
                      mode === 'event' ? null : (
                        <div className="flex flex-wrap gap-1.5">
                          {
                            // An exact time, or a regular check-in (like OpenClaw's heartbeat) that speaks up only if needed.
                            (
                              [
                                ['daily', 'Every day'],
                                ['weekly', 'Some days'],
                                ['hourly', 'Check in regularly'],
                                ['once', 'Once'],
                              ] as const
                            ).map(([value, label]) => (
                              <Chip
                                key={value}
                                on={field.state.value === value}
                                onClick={() => field.handleChange(value)}
                              >
                                {label}
                              </Chip>
                            ))
                          }
                        </div>
                      )
                    }
                  </form.Field>
                  {when === 'weekly' && (
                    <form.Field
                      name="days"
                      validators={{ onChange: ({ value }) => (value.length ? undefined : 'Pick a day') }}
                    >
                      {(field) => (
                        <fieldset className="flex gap-1.5" aria-label="Days">
                          {DAYS.map((d, i) => {
                            const on = field.state.value.includes(i)
                            return (
                              <button
                                // biome-ignore lint/suspicious/noArrayIndexKey: the seven weekdays
                                key={i}
                                type="button"
                                aria-pressed={on}
                                aria-label={DAY_LABELS[i]}
                                onClick={() =>
                                  field.handleChange(
                                    on ? field.state.value.filter((x) => x !== i) : [...field.state.value, i],
                                  )
                                }
                                className={cn(
                                  'flex size-8 items-center justify-center rounded-full border text-xs font-medium transition-colors',
                                  on
                                    ? 'border-foreground/20 bg-muted text-foreground'
                                    : 'text-muted-foreground hover:bg-accent',
                                )}
                              >
                                {d}
                              </button>
                            )
                          })}
                        </fieldset>
                      )}
                    </form.Field>
                  )}
                  {(when === 'daily' || when === 'weekly' || when === 'once') && (
                    <div
                      className={cn(
                        'grid gap-3',
                        when === 'once'
                          ? 'sm:grid-cols-[10rem_8rem_minmax(0,1fr)]'
                          : 'sm:grid-cols-[8rem_minmax(0,1fr)]',
                      )}
                    >
                      {when === 'once' && (
                        <form.Field name="date">
                          {(field) => (
                            <Field className="gap-1" data-invalid={!field.state.meta.isValid}>
                              <FieldLabel htmlFor="routine-date" className="text-xs font-normal text-muted-foreground">
                                On
                              </FieldLabel>
                              <Input
                                id="routine-date"
                                type="date"
                                min={today()}
                                value={field.state.value}
                                onChange={(e) => field.handleChange(e.target.value)}
                              />
                            </Field>
                          )}
                        </form.Field>
                      )}
                      <form.Field name="time">
                        {(field) => (
                          <Field className="gap-1">
                            <FieldLabel htmlFor="routine-time" className="text-xs font-normal text-muted-foreground">
                              At
                            </FieldLabel>
                            <Input
                              id="routine-time"
                              type="time"
                              value={field.state.value}
                              onChange={(e) => field.handleChange(e.target.value)}
                            />
                          </Field>
                        )}
                      </form.Field>
                      <form.Field name="timezone">
                        {(field) => (
                          <Field className="gap-1">
                            <FieldLabel htmlFor="routine-zone" className="text-xs font-normal text-muted-foreground">
                              Time zone
                            </FieldLabel>
                            <TimezonePicker
                              id="routine-zone"
                              value={field.state.value || shopZone}
                              // The shop's own zone is stored as "none", so it follows a later change in Shop settings.
                              onChange={(zone) => field.handleChange(zone === shopZone ? '' : zone)}
                            />
                          </Field>
                        )}
                      </form.Field>
                    </div>
                  )}
                  {when === 'hourly' && (
                    <form.AppField name="hours">
                      {(field) => (
                        <field.SelectField
                          label="Every"
                          options={ROUTINE_EVERY_HOURS.map((h) => ({
                            value: String(h),
                            label: h === 1 ? 'Hour' : `${h} hours`,
                          }))}
                        />
                      )}
                    </form.AppField>
                  )}
                  {when === 'event' && (
                    <form.AppField name="event">
                      {(field) => (
                        <field.SelectField
                          label="When"
                          options={(Object.keys(ROUTINE_EVENTS) as RoutineEvent[]).map((value) => ({
                            value,
                            label: ROUTINE_EVENTS[value],
                          }))}
                        />
                      )}
                    </form.AppField>
                  )}
                </Step>

                {/* A built-in routine (the brief) is made by the app: no runbook, nothing for an agent to use. */}
                {!builtIn && (
                  <>
                    <Step
                      n={2}
                      title="Runbook"
                      hint="Read by the agent on every run. Plain words, like you’d brief a teammate."
                    >
                      <form.AppField name="instructions">
                        {(field) => (
                          <field.MarkdownField
                            label="Runbook"
                            className="[&>label]:sr-only"
                            minRows={9}
                            placeholder={
                              when === 'hourly'
                                ? 'Goal: keep an eye on waiting chats. Check: chats waiting over an hour. Report: only if one is stuck, and which.'
                                : 'Goal: what this job is for. Check: what to look at. Report: what to tell you, in a few lines.'
                            }
                          />
                        )}
                      </form.AppField>
                    </Step>

                    <Step n={3} title="It may">
                      <form.Field name="toolsets">
                        {(field) => (
                          <Chips
                            options={Object.entries(ROUTINE_TOOLSETS)}
                            value={field.state.value}
                            onChange={field.handleChange}
                          />
                        )}
                      </form.Field>
                    </Step>
                  </>
                )}
                <Step n={builtIn ? 2 : 4} title="Tell me">
                  <div className="flex flex-wrap items-end gap-3">
                    <form.AppField name="notify">
                      {(field) => (
                        <field.SelectField
                          label="When"
                          className="min-w-56 flex-1"
                          options={[
                            { value: 'needed', label: 'Only when something needs me' },
                            { value: 'always', label: 'Every time' },
                            { value: 'never', label: 'Never, just keep a history' },
                          ]}
                        />
                      )}
                    </form.AppField>
                    {values.notify !== 'never' && (
                      <form.Field name="channels">
                        {(field) => (
                          <Chips
                            options={[
                              ['inbox', 'In the bell'],
                              ['telegram', 'On Telegram'],
                              // Only when this install can send email.
                              ...(canEmail ? [['email', 'By email'] as ['email', string]] : []),
                            ]}
                            value={field.state.value}
                            onChange={field.handleChange}
                          />
                        )}
                      </form.Field>
                    )}
                  </div>
                </Step>
              </>
            )}
          </div>
          {followUp || when === 'event' ? (
            <Preview v={values} zone={shopZone} />
          ) : (
            <JobSentence v={values} zone={shopZone} agent={builtIn ? 'the app' : nameOf(values.agentKey)} />
          )}
        </div>
        {save.error && (
          <div className={cn(inDialog && 'px-6 pb-3')}>
            <form.FormError error={save.error} />
          </div>
        )}
        {/* Always there; for a saved job they wait until something changed. */}
        <div
          className={cn(
            'flex items-center justify-end gap-2 border-t bg-background/95 py-3',
            // On the page it sticks to the bottom edge to edge; in a dialog it's the dialog's fixed last row.
            inDialog ? 'px-6' : 'sticky bottom-0 z-10 -mx-4 px-4 backdrop-blur md:-mx-6 md:px-6',
          )}
        >
          <span className="me-auto text-muted-foreground">
            {routine
              ? dirty
                ? 'You have unsaved changes'
                : 'All saved'
              : 'Once saved, it runs on its own until you pause it.'}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={Boolean(routine) && !dirty}
            onClick={() => (routine ? form.reset() : onCancel?.())}
          >
            {routine ? 'Discard' : 'Cancel'}
          </Button>
          <form.SubmitButton size="sm" disabled={Boolean(routine) && !dirty}>
            {routine ? 'Save changes' : template ? 'Turn on' : 'Create'}
          </form.SubmitButton>
        </div>
      </form>
    </form.AppForm>
  )
}

/**
 * "Describe it" (as in Hermes, where you just ask): the owner says the job in their own words and the AI fills in
 * the form below for them to check. Reacting to an event belongs on an agent's Triggers, so it says so.
 */
function DescribeIt({ onDraft }: { onDraft: (draft: JobDraftItem) => void }) {
  const [text, setText] = useState('')
  const [isEvent, setIsEvent] = useState(false)
  const fill = useMutation({
    mutationFn: () => draftJob(text),
    onSuccess: (draft) => {
      onDraft(draft)
      setIsEvent(draft.isEvent)
      toast.success('Filled in. Check it, then create.')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-3">
      <label htmlFor="describe-job" className="text-xs font-medium text-muted-foreground">
        Describe it
      </label>
      <div className="flex gap-2">
        <Input
          id="describe-job"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim().length >= 5) {
              e.preventDefault()
              fill.mutate()
            }
          }}
          placeholder="Every morning at 8, tell me what’s almost out of stock"
          className="bg-background"
        />
        <Button type="button" disabled={text.trim().length < 5 || fill.isPending} onClick={() => fill.mutate()}>
          {fill.isPending && <Spinner data-icon="inline-start" />}
          {fill.isPending ? 'Filling in…' : 'Fill in'}
        </Button>
      </div>
      {isEvent && (
        <p className="text-xs text-warning-foreground">
          This sounds like reacting when something happens. Add it on an agent’s Triggers instead, under “When something
          happens”.
        </p>
      )}
    </div>
  )
}

/** Today and tomorrow as YYYY-MM-DD on this device's calendar, for the date picker. */
const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const today = () => isoDay(new Date())
const tomorrow = () => isoDay(new Date(Date.now() + 86_400_000))

/** Hours and minutes of the shop's wall clock now, and today's weekday (0 = Sunday). */
function zoneNow(zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour12: false,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  )
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(parts.weekday))
  return { minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute), weekday }
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** When a timed job first runs, in words: "Tomorrow 09:00 · in 8h 40m". Computed here, no AI. */
function firstRun(v: FormValues, zone: string) {
  const now = zoneNow(v.timezone || zone)
  const [h, m] = v.time.split(':').map(Number)
  let inMinutes: number
  let day = 0
  if (v.when === 'once') {
    const target = new Date(`${v.date}T00:00:00`)
    const todayLocal = new Date(`${today()}T00:00:00`)
    day = Math.round((target.getTime() - todayLocal.getTime()) / 86_400_000)
    inMinutes = day * 1440 + (h ?? 9) * 60 + (m ?? 0) - now.minutes
    if (Number.isNaN(inMinutes) || inMinutes < 0) return 'That time has passed'
  } else if (v.when === 'hourly') {
    const every = Number(v.hours) || 1
    const nextHour = Math.floor(now.minutes / 60 / every) * every + every
    inMinutes = nextHour * 60 - now.minutes
    day = Math.floor((now.minutes + inMinutes) / 1440)
  } else {
    const at = (h ?? 9) * 60 + (m ?? 0)
    for (day = 0; day < 8; day++) {
      const weekday = (now.weekday + day) % 7
      if (v.when === 'weekly' && !v.days.includes(weekday)) continue
      if (day === 0 && at <= now.minutes) continue
      break
    }
    inMinutes = day * 1440 + at - now.minutes
  }
  const clock = (total: number) =>
    `${String(Math.floor((total % 1440) / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
  const at = clock(now.minutes + inMinutes)
  const label = day === 0 ? `Today ${at}` : day === 1 ? `Tomorrow ${at}` : `${DAY_NAMES[(now.weekday + day) % 7]} ${at}`
  const days = Math.floor(inMinutes / 1440)
  const hours = Math.floor((inMinutes % 1440) / 60)
  const mins = inMinutes % 60
  const left = days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins}m` : `${mins}m`
  return `${label} · in ${left}`
}

/** The whole job as one sentence that follows the form, and when it first runs. Ours, in plain shop words. */
function JobSentence({ v, zone, agent }: { v: FormValues; zone: string; agent: string }) {
  const trigger = triggerOf(v)
  const when = describeTrigger(trigger)
  const notify =
    v.notify === 'never'
      ? 'keeps a history without telling you'
      : `tells you by ${v.channels.map((c) => ROUTINE_CHANNEL_WORDS[c]).join(' and ') || 'nothing yet'} ${v.notify === 'always' ? 'every time' : 'only when something needs you'}`
  const job = v.name.trim() ? `“${v.name.trim()}”` : 'the job'
  return (
    <aside className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4 lg:sticky lg:top-4">
      <p className="text-[14px] leading-relaxed text-pretty text-foreground">
        <span className="font-semibold">{when}</span>, <span className="font-semibold text-primary">{agent}</span> does{' '}
        {job} and {notify}.
      </p>
      <p className="border-t pt-3 text-xs text-muted-foreground tabular-nums">First run: {firstRun(v, zone)}</p>
    </aside>
  )
}
