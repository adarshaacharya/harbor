import {
  AUTO_ASSIGN_MODES,
  type AutoAssignMode,
  shopStatus,
  WEEKDAYS,
  type Weekday,
  type WorkspaceSettings,
  workspaceSettingsBody,
} from '@omni/shared'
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
  off: { label: 'Off', hint: 'Teammates pick chats themselves from Unassigned.' },
  needed: {
    label: 'When a teammate is needed',
    hint: 'Chats the AI hands over, and every chat on channels where the AI is off.',
  },
  all: { label: 'Every new chat', hint: 'Each chat gets an owner, even while the AI answers it.' },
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

export function SettingsRouting() {
  const { data } = useQuery(workspaceQuery)
  return (
    <ContentSection
      title="Assignment & hours"
      desc="Who gets new chats, and what customers hear when the shop is closed."
    >
      {data ? <RoutingForm settings={data} /> : <Skeleton className="h-96" />}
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

function RoutingForm({ settings }: { settings: WorkspaceSettings }) {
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
        <Section
          title="Auto-assign"
          desc="New chats go to online teammates in turn, starting with whoever waited longest."
        >
          <form.Field name="autoAssign">
            {(field) => (
              <SettingsBox>
                {AUTO_ASSIGN_MODES.map((mode) => (
                  <label
                    key={mode}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 border-b px-4 py-3 last:border-b-0 has-focus-visible:bg-accent',
                      !canEdit && 'pointer-events-none opacity-60',
                    )}
                  >
                    <input
                      type="radio"
                      name="auto-assign"
                      checked={field.state.value === mode}
                      disabled={!canEdit}
                      onChange={() => field.handleChange(mode)}
                      onBlur={field.handleBlur}
                      className="mt-1 accent-primary"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">{MODES[mode].label}</span>
                      <span className="text-muted-foreground">{MODES[mode].hint}</span>
                    </span>
                  </label>
                ))}
              </SettingsBox>
            )}
          </form.Field>
          {draft.autoAssign !== 'off' && (
            <>
              <form.Field name="maxOpenChats">
                {(field) => (
                  <Field orientation="horizontal" className="max-w-md">
                    <FieldLabel htmlFor="max-open" className="flex-1">
                      Most open chats per teammate
                    </FieldLabel>
                    <Input
                      id="max-open"
                      inputMode="numeric"
                      className="w-20 text-end"
                      disabled={!canEdit}
                      value={field.state.value || ''}
                      placeholder="No limit"
                      onBlur={field.handleBlur}
                      onChange={(e) =>
                        field.handleChange(Math.min(500, Number(e.target.value.replace(/\D/g, '')) || 0))
                      }
                    />
                  </Field>
                )}
              </form.Field>
              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">
                  {online.length
                    ? `${online.length} of ${team.length} online. Each teammate sets Online or Away from their avatar menu.`
                    : 'Nobody is online, so new chats stay in Unassigned. Teammates go Online from their avatar menu.'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {team.map((m) => (
                    <span
                      key={m.id}
                      className="flex items-center gap-1.5 rounded-full border py-0.5 ps-0.5 pe-2.5 text-xs"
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
            </>
          )}
        </Section>

        <Section
          title="Business hours"
          desc="Outside these hours, customers the AI is not answering get your away message once."
        >
          <SettingsBox>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-3.5">
              <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  {draft.businessHours.enabled && (
                    <span
                      className={cn('size-2 rounded-full', status.open ? 'bg-success' : 'bg-muted-foreground/50')}
                    />
                  )}
                  {draft.businessHours.enabled
                    ? status.open
                      ? 'Open now'
                      : `Closed now${status.opensAt ? ` · opens ${status.opensAt}` : ''}`
                    : 'Always open'}
                </span>
                <span className="text-muted-foreground">
                  Times are in {settings.timezone.replaceAll('_', ' ')}.{' '}
                  <Link to="/settings/shop" className="underline underline-offset-2 hover:text-foreground">
                    Change
                  </Link>
                </span>
              </div>
              <form.Field name="businessHours.enabled">
                {(field) => (
                  <Switch
                    aria-label="Use business hours"
                    checked={field.state.value}
                    disabled={!canEdit}
                    onCheckedChange={field.handleChange}
                  />
                )}
              </form.Field>
            </div>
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
                    “We’ll reply {'{opens}'}” becomes “We’ll reply {status.opensAt ?? 'tomorrow at 10:00'}”. When the AI
                    is answering, it tells customers this itself. Leave empty to send nothing.
                  </FieldDescription>
                </Field>
              )}
            </form.Field>
          )}
        </Section>

        {canEdit && dirty && (
          <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-10 md:px-10">
            <span className="flex-1 text-muted-foreground">You have unsaved changes</span>
            <Button type="button" variant="ghost" onClick={() => form.reset()}>
              Discard
            </Button>
            <form.SubmitButton disabled={Boolean(badDay)}>Save changes</form.SubmitButton>
          </div>
        )}
      </form>
    </form.AppForm>
  )
}
