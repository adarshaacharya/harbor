import {
  AUTO_ASSIGN_MODES,
  type AutoAssignMode,
  shopStatus,
  WEEKDAYS,
  type Weekday,
  type WorkspaceSettings,
  workspaceSettingsBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ContactAvatar } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import { updateWorkspace, usersQuery, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

const MODES: Record<AutoAssignMode, { label: string; hint: string }> = {
  off: { label: 'Never', hint: 'Teammates pick chats from Unassigned themselves.' },
  needed: {
    label: 'Only when a person is needed',
    hint: 'When the AI passes a chat on, and on channels where the AI is off.',
  },
  all: { label: 'Every chat', hint: 'Each chat has a teammate, even while the AI answers it.' },
}

const DAY_LABELS: Record<Weekday, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
}

const rules = workspaceSettingsBody.shape
const routingForm = z.object({
  autoAssign: rules.autoAssign.unwrap(),
  maxOpenChats: rules.maxOpenChats.unwrap(),
  businessHours: rules.businessHours.unwrap(),
  awayMessage: rules.awayMessage.unwrap(),
})
type Draft = Pick<WorkspaceSettings, 'autoAssign' | 'maxOpenChats' | 'businessHours' | 'awayMessage'>

/** Handing out chats only matters to a team; a shop of one or two sees just its hours. */
const TEAM_SIZE = 3

export function SettingsRouting() {
  const { data } = useQuery(workspaceQuery)
  const { data: team } = useQuery(usersQuery)
  const assigning = (team?.length ?? 0) >= TEAM_SIZE
  return (
    <ContentSection
      title={assigning ? 'Assignment & hours' : 'Hours'}
      desc="For chats a person handles. The AI keeps answering either way."
    >
      {data && team ? <RoutingForm settings={data} assigning={assigning} /> : <Skeleton className="h-96" />}
    </ContentSection>
  )
}

function Section({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">{title}</h3>
        <p className="text-muted-foreground">{desc}</p>
      </div>
      {children}
    </section>
  )
}

/** One choice in a box of choices. */
function Choice({
  name,
  checked,
  disabled,
  onSelect,
  label,
  hint,
}: {
  name: string
  checked: boolean
  disabled: boolean
  onSelect: () => void
  label: React.ReactNode
  hint: React.ReactNode
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 border-b px-4 py-3 last:border-b-0 has-focus-visible:bg-accent',
        disabled && 'pointer-events-none opacity-60',
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="mt-1 accent-primary"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </span>
    </label>
  )
}

function RoutingForm({ settings, assigning }: { settings: WorkspaceSettings; assigning: boolean }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: team = [] } = useQuery(usersQuery)
  const saved: Draft = {
    autoAssign: settings.autoAssign,
    maxOpenChats: settings.maxOpenChats,
    businessHours: settings.businessHours,
    awayMessage: settings.awayMessage,
  }

  const save = useMutation({
    mutationFn: updateWorkspace,
    onSuccess: (next) => {
      queryClient.setQueryData(workspaceQuery.queryKey, next)
      toast.success('Saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: saved,
    validators: { onChange: routingForm },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      form.reset(value)
    },
  })
  const draft = useStore(form.store, (s) => s.values)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const badDay = WEEKDAYS.find((day) => {
    const h = draft.businessHours.days[day]
    return h.open && h.from >= h.to
  })
  const status = shopStatus(draft.businessHours, settings.timezone)
  const online = team.filter((m) => m.status === 'online')

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-8">
        {assigning && (
          <Section
            title="Give chats to a teammate automatically"
            desc="They go to whoever is online, one after another."
          >
            <SettingsBox>
              <form.Field name="autoAssign">
                {(field) =>
                  AUTO_ASSIGN_MODES.map((mode) => (
                    <Choice
                      key={mode}
                      name="auto-assign"
                      checked={field.state.value === mode}
                      disabled={!canEdit}
                      onSelect={() => field.handleChange(mode)}
                      label={MODES[mode].label}
                      hint={MODES[mode].hint}
                    />
                  ))
                }
              </form.Field>
              {draft.autoAssign !== 'off' && (
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 bg-muted/40 px-4 py-3">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <span className="text-xs text-muted-foreground">
                      {online.length
                        ? `${online.length} of ${team.length} online · each teammate sets Online or Away from their avatar`
                        : 'Nobody is online, so chats wait in Unassigned · go Online from your avatar'}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {team.map((m) => (
                        <span
                          key={m.id}
                          className="flex items-center gap-1.5 rounded-full border bg-background py-0.5 ps-0.5 pe-2.5 text-xs"
                        >
                          <ContactAvatar name={m.name || m.email} size="sm" className="[&>span]:size-5" />
                          {m.name}
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              m.status === 'online' ? 'bg-success' : 'bg-muted-foreground/50',
                            )}
                            title={m.status === 'online' ? 'Online' : 'Away'}
                          />
                        </span>
                      ))}
                    </div>
                  </div>
                  <form.Field name="maxOpenChats">
                    {(field) => (
                      <label htmlFor="max-open" className="flex items-center gap-2 text-muted-foreground">
                        Up to
                        <Input
                          id="max-open"
                          inputMode="numeric"
                          className="h-8 w-20 bg-background text-end"
                          disabled={!canEdit}
                          value={field.state.value || ''}
                          placeholder="any"
                          onBlur={field.handleBlur}
                          onChange={(e) =>
                            field.handleChange(Math.min(500, Number(e.target.value.replace(/\D/g, '')) || 0))
                          }
                        />
                        open chats each
                      </label>
                    )}
                  </form.Field>
                </div>
              )}
            </SettingsBox>
          </Section>
        )}

        <Section title="Team hours" desc="When your team is off, customers waiting for a person get your away message.">
          <SettingsBox>
            <form.Field name="businessHours.enabled">
              {(field) => (
                <>
                  <Choice
                    name="hours"
                    checked={!field.state.value}
                    disabled={!canEdit}
                    onSelect={() => field.handleChange(false)}
                    label="Always available"
                    hint="No away message."
                  />
                  <Choice
                    name="hours"
                    checked={field.state.value}
                    disabled={!canEdit}
                    onSelect={() => field.handleChange(true)}
                    label={
                      <span className="flex items-center gap-2">
                        Set hours
                        {field.state.value && (
                          <span
                            className={cn(
                              'flex items-center gap-1.5 text-xs font-normal',
                              status.open ? 'text-success' : 'text-muted-foreground',
                            )}
                          >
                            <span
                              className={cn(
                                'size-1.5 rounded-full',
                                status.open ? 'bg-success' : 'bg-muted-foreground/50',
                              )}
                            />
                            {status.open
                              ? 'Team in now'
                              : `Team off now${status.opensAt ? ` · back ${status.opensAt}` : ''}`}
                          </span>
                        )}
                      </span>
                    }
                    hint={
                      <>
                        Times in {settings.timezone.replaceAll('_', ' ')}.{' '}
                        <Link to="/settings/shop" className="underline underline-offset-2 hover:text-foreground">
                          Change
                        </Link>
                      </>
                    }
                  />
                </>
              )}
            </form.Field>
            {draft.businessHours.enabled &&
              WEEKDAYS.map((day) => {
                const h = draft.businessHours.days[day]
                return (
                  <div key={day} className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5 last:border-b-0">
                    <form.Field name={`businessHours.days.${day}.open`}>
                      {(field) => (
                        <Switch
                          aria-label={`Open on ${DAY_LABELS[day]}`}
                          checked={field.state.value}
                          disabled={!canEdit}
                          onCheckedChange={field.handleChange}
                        />
                      )}
                    </form.Field>
                    <span className={cn('w-24', h.open ? 'text-foreground' : 'text-muted-foreground')}>
                      {DAY_LABELS[day]}
                    </span>
                    {h.open ? (
                      <span className="flex items-center gap-2">
                        <form.Field name={`businessHours.days.${day}.from`}>
                          {(field) => (
                            <Input
                              type="time"
                              aria-label={`${DAY_LABELS[day]} opens`}
                              className={cn('h-8 w-28', h.from >= h.to && 'border-destructive')}
                              disabled={!canEdit}
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                            />
                          )}
                        </form.Field>
                        <span className="text-muted-foreground">to</span>
                        <form.Field name={`businessHours.days.${day}.to`}>
                          {(field) => (
                            <Input
                              type="time"
                              aria-label={`${DAY_LABELS[day]} closes`}
                              className={cn('h-8 w-28', h.from >= h.to && 'border-destructive')}
                              disabled={!canEdit}
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                            />
                          )}
                        </form.Field>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Closed</span>
                    )}
                  </div>
                )
              })}
          </SettingsBox>
          {badDay && <p className="text-destructive">{DAY_LABELS[badDay]}: closing time must be after opening time.</p>}
          {draft.businessHours.enabled && (
            <form.Field name="awayMessage">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="away-message">Away message</FieldLabel>
                  <Textarea
                    id="away-message"
                    className="min-h-20"
                    maxLength={1000}
                    disabled={!canEdit}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  <FieldDescription>
                    Write <code className="rounded bg-muted px-1 text-xs">{'{opens}'}</code> to say when you open, e.g.
                    “We’ll reply {'{opens}'}” becomes “We’ll reply {status.opensAt ?? 'tomorrow at 10:00'}”. Leave empty
                    to send nothing.
                  </FieldDescription>
                </Field>
              )}
            </form.Field>
          )}
        </Section>

        {canEdit && (
          <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-10 md:px-10">
            <span className="flex-1 text-muted-foreground">
              {dirty ? 'You have unsaved changes' : 'All changes saved'}
            </span>
            <Button type="button" variant="ghost" disabled={!dirty} onClick={() => form.reset()}>
              Discard
            </Button>
            <form.SubmitButton disabled={!dirty || Boolean(badDay)}>Save changes</form.SubmitButton>
          </div>
        )}
      </form>
    </form.AppForm>
  )
}
