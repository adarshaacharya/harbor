import {
  CUSTOMER_EVENTS,
  FOLLOW_UP_CONDITIONS,
  FOLLOW_UP_STOPS,
  isOrderEvent,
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
} from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { createRoutine, updateRoutine } from '@/lib/api'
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
    when: z.enum(['daily', 'weekly', 'hourly', 'event']),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time'),
    days: z.array(z.number()),
    hours: z.string(),
    event: z.string(),
    toolsets: z.array(z.string()),
    notify: z.enum(['always', 'needed', 'never']),
    channels: z.array(z.string()),
    firstAfter: number,
    firstUnit: z.enum(['hours', 'days']),
    gapHours: number,
    maxMessages: number,
    giveUpAfterDays: number,
    cooldownDays: number,
    onlyIf: z.array(z.string()),
    stopWhen: z.array(z.string()),
  })
  .superRefine((v, ctx) => {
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

function toForm(source?: RoutineItem | RoutineTemplate): FormValues {
  const t = source?.trigger
  const f = source?.followUp ?? DEFAULT_FOLLOW_UP
  const inDays = f.firstAfterHours >= 24 && f.firstAfterHours % 24 === 0
  return {
    name: source?.name ?? '',
    instructions: source?.instructions ?? '',
    kind: source?.followUp ? 'follow_up' : 'report',
    when: t?.type ?? 'daily',
    time: t && 'time' in t ? t.time : '09:00',
    days: t?.type === 'weekly' ? t.days : [1, 2, 3, 4, 5],
    hours: t?.type === 'hourly' ? String(t.hours) : '3',
    event: t?.type === 'event' ? t.event : 'order.placed',
    toolsets: source?.toolsets ?? ['shop'],
    notify: source?.notify ?? 'needed',
    channels: source?.channels ?? ['inbox'],
    firstAfter: String(inDays ? f.firstAfterHours / 24 : f.firstAfterHours),
    firstUnit: inDays ? 'days' : 'hours',
    gapHours: String(f.gapHours),
    maxMessages: String(f.maxMessages),
    giveUpAfterDays: String(f.giveUpAfterDays),
    cooldownDays: String(f.cooldownDays),
    onlyIf: f.onlyIf,
    stopWhen: f.stopWhen,
  }
}

function triggerOf(v: FormValues): RoutineTrigger {
  if (v.kind === 'follow_up' || v.when === 'event') return { type: 'event', event: v.event as RoutineEvent }
  if (v.when === 'weekly') return { type: 'weekly', time: v.time, days: v.days }
  if (v.when === 'hourly') return { type: 'hourly', hours: Number(v.hours) as (typeof ROUTINE_EVERY_HOURS)[number] }
  return { type: 'daily', time: v.time }
}

/** Checks and stops that make sense for the event (order ones only for order events). */
const fits = (event: string, item: { order: boolean }) => !item.order || isOrderEvent(event)

function followUpOf(v: FormValues): RoutineFollowUp {
  return {
    firstAfterHours: Number(v.firstAfter) * (v.firstUnit === 'days' ? 24 : 1),
    gapHours: Number(v.gapHours),
    maxMessages: Number(v.maxMessages),
    giveUpAfterDays: Number(v.giveUpAfterDays),
    cooldownDays: Number(v.cooldownDays),
    onlyIf: v.onlyIf.filter((k) =>
      fits(v.event, FOLLOW_UP_CONDITIONS[k as keyof typeof FOLLOW_UP_CONDITIONS]),
    ) as RoutineFollowUp['onlyIf'],
    stopWhen: v.stopWhen.filter((k) =>
      fits(v.event, FOLLOW_UP_STOPS[k as keyof typeof FOLLOW_UP_STOPS]),
    ) as RoutineFollowUp['stopWhen'],
  }
}

/** Checkboxes over a list of keys. */
function CheckList({
  id,
  legend,
  options,
  value,
  onChange,
  inline,
}: {
  id: string
  legend: string
  options: [string, string][]
  value: string[]
  onChange: (value: string[]) => void
  inline?: boolean
}) {
  return (
    <FieldSet className="gap-2">
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className={cn('flex', inline ? 'h-9 items-center gap-4' : 'flex-col gap-2')}>
        {options.map(([key, label]) => (
          <Field key={key} orientation="horizontal" className={cn('gap-2.5', inline && 'w-auto gap-2')}>
            <Checkbox
              id={`${id}-${key}`}
              checked={value.includes(key)}
              onCheckedChange={(checked) => onChange(checked ? [...value, key] : value.filter((k) => k !== key))}
            />
            <FieldLabel htmlFor={`${id}-${key}`} className="font-normal">
              {label}
            </FieldLabel>
          </Field>
        ))}
      </div>
    </FieldSet>
  )
}

/**
 * The routine editor: when it runs, what the AI should do (in plain words), and either what it may use and when to
 * tell you (a report), or how to follow up with the customer (a follow-up). Used to write a new routine, to adjust a
 * template before adding it, and to edit one.
 */
export function RoutineForm({
  routine,
  template,
  onDone,
  onCancel,
}: {
  routine?: RoutineItem
  template?: RoutineTemplate
  onDone: () => void
  onCancel: () => void
}) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: RoutineBody) =>
      routine ? updateRoutine(routine.id, body) : createRoutine({ ...body, templateKey: template?.key }),
    onSuccess: (saved) => {
      toast.success(routine ? 'Routine saved' : `“${saved.name}” ${template ? 'installed' : 'created'}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: toForm(routine ?? template),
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
          notify: followUp && value.notify === 'always' ? 'needed' : value.notify,
          channels: followUp ? ['inbox'] : value.channels,
          enabled: routine?.enabled ?? true,
        }),
      )
    },
  })
  const kind = useStore(form.store, (s) => s.values.kind)
  const when = useStore(form.store, (s) => s.values.when)
  const event = useStore(form.store, (s) => s.values.event)
  const followUp = kind === 'follow_up'

  const numberField = (
    name: 'firstAfter' | 'gapHours' | 'maxMessages' | 'giveUpAfterDays' | 'cooldownDays',
    label: string,
    suffix: string,
    input?: React.ReactNode,
  ) => (
    <form.Field name={name}>
      {(field) => (
        <Field data-invalid={!field.state.meta.isValid}>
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
            {input ?? <span className="text-xs text-muted-foreground">{suffix}</span>}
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

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <FieldGroup className="gap-4">
          <form.AppField name="name">
            {(field) => <field.TextField label="Name" placeholder="Slow sellers" maxLength={80} />}
          </form.AppField>

          <form.Field name="kind">
            {(field) => (
              <ViewTabs
                label="What it does"
                value={field.state.value}
                onChange={(next) => {
                  field.handleChange(next)
                  // A follow-up starts on something a customer did.
                  if (next === 'follow_up' && !(CUSTOMER_EVENTS as readonly string[]).includes(event)) {
                    form.setFieldValue('event', 'order.placed')
                  }
                }}
                tabs={[
                  { value: 'report', label: 'Report to me' },
                  { value: 'follow_up', label: 'Message the customer' },
                ]}
                className="self-start"
              />
            )}
          </form.Field>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {!followUp && (
              <form.AppField name="when">
                {(field) => (
                  <field.SelectField
                    label="When"
                    options={[
                      { value: 'daily', label: 'Every day' },
                      { value: 'weekly', label: 'On certain days' },
                      { value: 'hourly', label: 'Every few hours' },
                      { value: 'event', label: 'When something happens' },
                    ]}
                  />
                )}
              </form.AppField>
            )}
            {!followUp && (when === 'daily' || when === 'weekly') && (
              <form.Field name="time">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor="routine-time">At</FieldLabel>
                    <Input
                      id="routine-time"
                      type="time"
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                  </Field>
                )}
              </form.Field>
            )}
            {!followUp && when === 'hourly' && (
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
            {(followUp || when === 'event') && (
              <form.AppField name="event">
                {(field) => (
                  <field.SelectField
                    label={followUp ? 'When' : 'Event'}
                    options={(followUp ? CUSTOMER_EVENTS : (Object.keys(ROUTINE_EVENTS) as RoutineEvent[])).map(
                      (value) => ({ value, label: ROUTINE_EVENTS[value] }),
                    )}
                  />
                )}
              </form.AppField>
            )}
          </div>
          {!followUp && when === 'weekly' && (
            <form.Field name="days" validators={{ onChange: ({ value }) => (value.length ? undefined : 'Pick a day') }}>
              {(field) => (
                <fieldset className="-mt-1 flex gap-1.5" aria-label="Days">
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
                          field.handleChange(on ? field.state.value.filter((x) => x !== i) : [...field.state.value, i])
                        }
                        className={cn(
                          'flex size-8 items-center justify-center rounded-full border text-xs font-medium transition-colors',
                          on
                            ? 'border-primary bg-primary text-primary-foreground'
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

          <form.AppField name="instructions">
            {(field) =>
              followUp ? (
                <field.TextareaField
                  label="What should the AI get done?"
                  rows={3}
                  placeholder="Get {order} paid online. Remind the customer kindly with the payment link."
                  description="The AI messages the customer in their chat. {order}, {customer} and {product} are filled in."
                />
              ) : (
                <field.TextareaField
                  label="What should the AI do?"
                  rows={5}
                  placeholder="List products that sold little this week and suggest one idea for each."
                  description="Plain words, like you would brief a teammate."
                />
              )
            }
          </form.AppField>

          {followUp ? (
            <>
              <form.Field name="onlyIf">
                {(field) => (
                  <CheckList
                    id="only-if"
                    legend="Only if"
                    options={Object.entries(FOLLOW_UP_CONDITIONS)
                      .filter(([, c]) => fits(event, c))
                      .map(([key, c]) => [key, c.label])}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
              <FieldSet className="gap-2">
                <FieldLegend variant="label">Messages</FieldLegend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {event === 'restock.requested' ? (
                    <Field>
                      <span className="text-xs text-muted-foreground">First</span>
                      <span className="flex h-8 items-center">When it is back</span>
                    </Field>
                  ) : (
                    numberField(
                      'firstAfter',
                      'First after',
                      '',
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
                  {numberField('gapHours', 'Then every', 'hours')}
                  {numberField('maxMessages', 'At most', 'times')}
                  {numberField('giveUpAfterDays', 'Give up after', 'days')}
                </div>
              </FieldSet>
              <form.Field name="stopWhen">
                {(field) => (
                  <CheckList
                    id="stop-when"
                    legend="Stop when"
                    options={Object.entries(FOLLOW_UP_STOPS)
                      .filter(([, c]) => fits(event, c))
                      .map(([key, c]) => [key, c.label])}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
              <div className="grid gap-3 sm:grid-cols-2">
                {numberField('cooldownDays', 'Not again for the same customer for', 'days (0: no limit)')}
                <form.AppField name="notify">
                  {(field) => (
                    <field.SelectField
                      label="Tell me"
                      options={[
                        { value: 'needed', label: 'When it needs a teammate' },
                        { value: 'never', label: 'Never, just end it' },
                      ]}
                    />
                  )}
                </form.AppField>
              </div>
              <FieldDescription className="-mt-2">
                No messages in quiet hours (Settings → Shop) or to customers who opted out. A teammate who takes over
                the chat pauses it.
              </FieldDescription>
            </>
          ) : (
            <>
              <form.Field name="toolsets">
                {(field) => (
                  <CheckList
                    id="toolset"
                    legend="It may"
                    options={Object.entries(ROUTINE_TOOLSETS)}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <form.AppField name="notify">
                  {(field) => (
                    <field.SelectField
                      label="Tell me"
                      options={[
                        { value: 'needed', label: 'Only when something needs me' },
                        { value: 'always', label: 'Every time' },
                        { value: 'never', label: 'Never, just keep a history' },
                      ]}
                    />
                  )}
                </form.AppField>
                <form.Field name="channels">
                  {(field) => (
                    <CheckList
                      id="channel"
                      legend="By"
                      inline
                      options={[
                        ['inbox', 'Notifications'],
                        ['telegram', 'Telegram'],
                      ]}
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
              </div>
              <FieldDescription className="-mt-2">
                Owners and admins hear about it. Telegram needs the shop’s bot in Settings → Telegram.
              </FieldDescription>
            </>
          )}
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <form.SubmitButton>{routine ? 'Save' : template ? 'Install' : 'Create routine'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
