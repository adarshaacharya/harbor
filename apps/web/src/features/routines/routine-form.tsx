import {
  ROUTINE_EVENTS,
  ROUTINE_EVERY_HOURS,
  ROUTINE_TOOLSETS,
  type RoutineBody,
  type RoutineEvent,
  type RoutineItem,
  type RoutineTemplate,
  type RoutineToolset,
  type RoutineTrigger,
  routineBody,
} from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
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

const formSchema = z.object({
  name: routineBody.shape.name,
  instructions: routineBody.shape.instructions,
  when: z.enum(['daily', 'weekly', 'hourly', 'event']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time'),
  days: z.array(z.number()),
  hours: z.string(),
  event: z.string(),
  toolsets: z.array(z.string()),
  notify: z.enum(['always', 'needed', 'never']),
  channels: z.array(z.string()),
})
type FormValues = z.infer<typeof formSchema>

function toForm(source?: RoutineItem | RoutineTemplate): FormValues {
  const t = source?.trigger
  return {
    name: source?.name ?? '',
    instructions: source?.instructions ?? '',
    when: t?.type ?? 'daily',
    time: t && 'time' in t ? t.time : '09:00',
    days: t?.type === 'weekly' ? t.days : [1, 2, 3, 4, 5],
    hours: t?.type === 'hourly' ? String(t.hours) : '3',
    event: t?.type === 'event' ? t.event : 'order.placed',
    toolsets: source?.toolsets ?? ['shop'],
    notify: source?.notify ?? 'needed',
    channels: source?.channels ?? ['inbox'],
  }
}

function triggerOf(v: FormValues): RoutineTrigger {
  if (v.when === 'weekly') return { type: 'weekly', time: v.time, days: v.days }
  if (v.when === 'hourly') return { type: 'hourly', hours: Number(v.hours) as (typeof ROUTINE_EVERY_HOURS)[number] }
  if (v.when === 'event') return { type: 'event', event: v.event as RoutineEvent }
  return { type: 'daily', time: v.time }
}

/**
 * The routine editor: when it runs, what the AI should do (in plain words), what it may use, and when to tell
 * you. Used to write a new routine, to adjust a template before adding it, and to edit one.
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
      toast.success(routine ? 'Routine saved' : `“${saved.name}” added`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: toForm(routine ?? template),
    validators: { onChange: formSchema },
    onSubmit: ({ value }) =>
      save.mutateAsync(
        routineBody.parse({
          name: value.name,
          instructions: value.instructions,
          trigger: triggerOf(value),
          toolsets: value.toolsets,
          notify: value.notify,
          channels: value.channels,
          enabled: routine?.enabled ?? true,
        }),
      ),
  })
  const when = useStore(form.store, (s) => s.values.when)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <FieldGroup className="gap-4">
          <form.AppField name="name">
            {(field) => <field.TextField label="Name" placeholder="Slow sellers" maxLength={80} />}
          </form.AppField>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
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
            {(when === 'daily' || when === 'weekly') && (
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
                    label="Event"
                    options={Object.entries(ROUTINE_EVENTS).map(([value, label]) => ({ value, label }))}
                  />
                )}
              </form.AppField>
            )}
          </div>
          {when === 'weekly' && (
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
            {(field) => (
              <field.TextareaField
                label="What should the AI do?"
                rows={5}
                placeholder="List products that sold little this week and suggest one idea for each."
                description="Plain words, like you would brief a teammate."
              />
            )}
          </form.AppField>

          <form.Field name="toolsets">
            {(field) => (
              <FieldSet className="gap-2">
                <FieldLegend variant="label">It may</FieldLegend>
                <div className="flex flex-col gap-2">
                  {(Object.entries(ROUTINE_TOOLSETS) as [RoutineToolset, string][]).map(([key, label]) => (
                    <Field key={key} orientation="horizontal" className="gap-2.5">
                      <Checkbox
                        id={`toolset-${key}`}
                        checked={field.state.value.includes(key)}
                        onCheckedChange={(checked) =>
                          field.handleChange(
                            checked ? [...field.state.value, key] : field.state.value.filter((k) => k !== key),
                          )
                        }
                      />
                      <FieldLabel htmlFor={`toolset-${key}`} className="font-normal">
                        {label}
                      </FieldLabel>
                    </Field>
                  ))}
                </div>
              </FieldSet>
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
                <FieldSet className="gap-2">
                  <FieldLegend variant="label">By</FieldLegend>
                  <div className="flex h-9 items-center gap-4">
                    {(
                      [
                        ['inbox', 'Notifications'],
                        ['telegram', 'Telegram'],
                      ] as const
                    ).map(([key, label]) => (
                      <Field key={key} orientation="horizontal" className="w-auto gap-2">
                        <Checkbox
                          id={`channel-${key}`}
                          checked={field.state.value.includes(key)}
                          onCheckedChange={(checked) =>
                            field.handleChange(
                              checked ? [...field.state.value, key] : field.state.value.filter((k) => k !== key),
                            )
                          }
                        />
                        <FieldLabel htmlFor={`channel-${key}`} className="font-normal">
                          {label}
                        </FieldLabel>
                      </Field>
                    ))}
                  </div>
                </FieldSet>
              )}
            </form.Field>
          </div>
          <FieldDescription className="-mt-2">
            Owners and admins hear about it. Telegram needs the shop’s bot in Settings → Telegram.
          </FieldDescription>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <form.SubmitButton>{routine ? 'Save' : 'Add routine'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
