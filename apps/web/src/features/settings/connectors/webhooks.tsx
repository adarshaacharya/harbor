import {
  WEBHOOK_EVENTS,
  type WebhookBody,
  type WebhookDeliveryItem,
  type WebhookEvent,
  type WebhookItem,
  webhookBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { ArrowLeft, ChevronRight, Copy, MoreHorizontal, Plus, Send, Trash2, TriangleAlert, Webhook } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import {
  changeWebhook,
  createWebhook,
  deleteWebhook,
  resendDelivery,
  testWebhook,
  updateWebhook,
  webhookDeliveriesQuery,
  webhookSecret,
  webhooksQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { hostOf } from '.'

const ALL_EVENTS = Object.keys(WEBHOOK_EVENTS) as WebhookEvent[]
const eventsText = (events: WebhookEvent[]) =>
  events.length === ALL_EVENTS.length
    ? 'All events'
    : events.length <= 2
      ? events.map((e) => WEBHOOK_EVENTS[e]).join(', ')
      : `${events.length} events`

/** On Settings → Connectors: where the shop's events go, with a way to add one. */
export function WebhooksSection({ canEdit }: { canEdit: boolean }) {
  const { data: hooks = [], isPending } = useQuery({ ...webhooksQuery, enabled: canEdit })
  if (!canEdit) return null
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">Webhooks</h3>
          <p className="text-xs text-muted-foreground">
            Send new orders and other events to Zapier, n8n, Make or your own system.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/connectors/webhooks/new">
            <Plus data-icon="inline-start" />
            Add webhook
          </Link>
        </Button>
      </div>
      {isPending ? (
        <Skeleton className="h-14 rounded-xl" />
      ) : (
        hooks.length > 0 && (
          <SettingsBox className="divide-y">
            {hooks.map((h) => (
              <WebhookRow key={h.id} hook={h} />
            ))}
          </SettingsBox>
        )
      )}
    </section>
  )
}

function WebhookRow({ hook: h }: { hook: WebhookItem }) {
  const broken = !h.enabled && Boolean(h.offReason)
  return (
    <Link
      to="/settings/connectors/webhooks/$webhookId"
      params={{ webhookId: h.id }}
      className={cn(
        'flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60',
        !h.enabled && 'opacity-60',
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Webhook className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {hostOf(h.url)}
          <span
            className={cn(
              'size-1.5 rounded-full',
              broken ? 'bg-destructive' : h.enabled ? 'bg-success' : 'bg-faint-foreground',
            )}
            title={broken ? 'Stopped' : h.enabled ? 'On' : 'Off'}
          />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {eventsText(h.events)}
          {h.stats.lastAt && ` · sent ${formatDistanceToNowStrict(new Date(h.stats.lastAt), { addSuffix: true })}`}
          {h.stats.failed7d > 0 && ` · ${h.stats.failed7d} failed this week`}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

/** Ticks for the events a webhook gets. */
function EventPicker({
  value,
  onChange,
  disabled,
}: {
  value: WebhookEvent[]
  onChange: (events: WebhookEvent[]) => void
  disabled?: boolean
}) {
  return (
    <div className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
      {ALL_EVENTS.map((e) => (
        <Label key={e} className="flex items-center gap-2 font-normal">
          <Checkbox
            checked={value.includes(e)}
            disabled={disabled}
            onCheckedChange={(on) => onChange(on ? [...value, e] : value.filter((x) => x !== e))}
          />
          {WEBHOOK_EVENTS[e]}
        </Label>
      ))}
    </div>
  )
}

const form = webhookBody.extend({})

/** The address, events (when adding) and the optional header; editing keeps the secret. */
function WebhookForm({ hook, onSaved }: { hook?: WebhookItem; onSaved?: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const save = useMutation({
    mutationFn: (body: WebhookBody) => (hook ? updateWebhook(hook.id, body) : createWebhook(body)),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: webhooksQuery.queryKey })
      toast.success(hook ? 'Saved' : 'Webhook added. Send a test to try it.')
      if (hook) onSaved?.()
      else void navigate({ to: '/settings/connectors/webhooks/$webhookId', params: { webhookId: saved.id } })
    },
  })
  const f = useAppForm({
    defaultValues: {
      url: hook?.url ?? '',
      events: hook?.events ?? (['order.placed'] as WebhookEvent[]),
      headerName: hook?.headerName ?? '',
      headerValue: '',
    } as z.input<typeof form>,
    validators: { onSubmit: form },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        url: value.url,
        events: value.events,
        headerName: value.headerName || null,
        ...(value.headerValue ? { headerValue: value.headerValue } : {}),
      }),
  })
  const headerName = useStore(f.store, (st) => st.values.headerName ?? '')
  return (
    <f.AppForm>
      <form onSubmit={submitWith(f)} noValidate className="flex max-w-xl flex-col gap-4">
        <f.AppField name="url">
          {(field) => (
            <field.TextField
              label="Address"
              placeholder="https://hooks.zapier.com/hooks/catch/…"
              description={
                hook
                  ? 'Keys in the address are hidden. Leave it as is to keep the saved one.'
                  : 'The webhook address Zapier, n8n or Make gives you. It’s kept encrypted.'
              }
            />
          )}
        </f.AppField>
        {!hook && (
          <f.AppField name="events">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label>Events</Label>
                <EventPicker value={field.state.value} onChange={field.handleChange} />
                {field.state.meta.errors.length > 0 && (
                  <p className="text-xs text-destructive">Pick at least one event</p>
                )}
              </div>
            )}
          </f.AppField>
        )}
        <f.AppField name="headerName">
          {(field) => (
            <field.TextField
              label="Password header (optional)"
              placeholder="X-Password"
              maxLength={80}
              description="For n8n’s header auth: sent with every event."
            />
          )}
        </f.AppField>
        {headerName.trim() && (
          <f.AppField name="headerValue">
            {(field) => (
              <field.PasswordField
                label="Header value"
                placeholder={hook?.hasHeaderValue ? 'Saved · paste to change' : 'Paste the value'}
              />
            )}
          </f.AppField>
        )}
        <f.FormError error={save.error} />
        <div className="flex gap-2">
          <f.SubmitButton>{hook ? 'Save' : 'Add webhook'}</f.SubmitButton>
          {!hook && (
            <Button asChild variant="ghost">
              <Link to="/settings/connectors">Cancel</Link>
            </Button>
          )}
        </div>
      </form>
    </f.AppForm>
  )
}

function BackLink() {
  return (
    <Link
      to="/settings/connectors"
      className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" />
      Connectors
    </Link>
  )
}

/** Settings → Connectors → Add webhook. */
export function NewWebhook() {
  return (
    <div className="flex flex-col gap-5.5">
      <div className="flex flex-col gap-2">
        <BackLink />
        <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">Add webhook</h2>
        <p className="text-muted-foreground">Each event you pick is sent to this address as it happens.</p>
      </div>
      <WebhookForm />
    </div>
  )
}

/** One webhook: on or off, its events, the secret, a test, and what was sent. */
export function WebhookPage({ webhookId }: { webhookId: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: hooks, isPending } = useQuery(webhooksQuery)
  const hook = hooks?.find((h) => h.id === webhookId)
  const [confirm, setConfirm] = useState(false)
  const set = (next: WebhookItem) =>
    queryClient.setQueryData(webhooksQuery.queryKey, (list = []) => list.map((h) => (h.id === next.id ? next : h)))
  const change = useMutation({
    mutationFn: (body: Parameters<typeof changeWebhook>[1]) => changeWebhook(webhookId, body),
    onSuccess: set,
    onError: (err) => toast.error(err.message),
  })
  const test = useMutation({
    mutationFn: () => testWebhook(webhookId),
    onSuccess: () => {
      toast.success('Test sent. It shows below in a few seconds.')
      void queryClient.invalidateQueries({ queryKey: ['webhooks', webhookId, 'deliveries'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteWebhook(webhookId),
    onSuccess: () => {
      toast.success('Webhook removed')
      void queryClient.invalidateQueries({ queryKey: webhooksQuery.queryKey })
      void navigate({ to: '/settings/connectors' })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="h-96 rounded-xl" />
  if (!hook)
    return (
      <div className="flex flex-col items-start gap-3 text-muted-foreground">
        This webhook was removed.
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/connectors">Back to connectors</Link>
        </Button>
      </div>
    )

  const h = hook
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <BackLink />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
            <h2 className="truncate text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">
              {hostOf(h.url)}
            </h2>
            <p className="truncate text-muted-foreground">
              {h.stats.sent7d} sent this week{h.stats.failed7d > 0 && `, ${h.stats.failed7d} failed`}
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={!canEdit || test.isPending} onClick={() => test.mutate()}>
            <Send data-icon="inline-start" />
            Send test
          </Button>
          <span className="flex items-center gap-2 text-muted-foreground">
            {h.enabled ? 'On' : 'Off'}
            <Switch
              checked={h.enabled}
              disabled={!canEdit || change.isPending}
              onCheckedChange={(enabled) => change.mutate({ enabled })}
              aria-label="Webhook on or off"
            />
          </span>
          {canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                  <Trash2 />
                  Remove webhook
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {!h.enabled && h.offReason && (
          <div className="flex gap-2 rounded-[10px] bg-destructive/8 px-3 py-2.5 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="text-pretty">Stopped: {h.offReason} Fix the address, then turn it back on.</span>
          </div>
        )}
      </div>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-[13px] font-semibold text-foreground">Events</h3>
        <SettingsBox className="px-4 py-3.5">
          <EventPicker
            value={h.events}
            disabled={!canEdit || change.isPending}
            onChange={(events) =>
              events.length ? change.mutate({ events }) : toast.error('Keep at least one event, or turn it off')
            }
          />
        </SettingsBox>
      </section>

      <Secret webhookId={h.id} />

      <Deliveries webhookId={h.id} />

      {canEdit && (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold text-foreground">Connection</h3>
          <WebhookForm hook={h} />
        </section>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this webhook?</AlertDialogTitle>
            <AlertDialogDescription>
              Events stop going to {hostOf(h.url)} and its log is deleted. To pause it instead, switch it off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The signing secret, for a developer to check that events really come from the shop. */
function Secret({ webhookId }: { webhookId: string }) {
  const { data } = useQuery({ queryKey: ['webhooks', webhookId, 'secret'], queryFn: () => webhookSecret(webhookId) })
  const copy = () =>
    data &&
    navigator.clipboard.writeText(data.secret).then(
      () => toast.success('Secret copied'),
      () => toast.error('Couldn’t copy; select it and copy by hand'),
    )
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[13px] font-semibold text-foreground">Signing secret</h3>
        <p className="text-xs text-muted-foreground">
          Optional: your developer can use it to check events really come from your shop (Standard Webhooks).
        </p>
      </div>
      <div className="flex max-w-xl gap-2">
        <PasswordInput readOnly value={data?.secret ?? ''} aria-label="Signing secret" className="font-mono" />
        <Button variant="outline" disabled={!data} onClick={copy}>
          <Copy data-icon="inline-start" />
          Copy
        </Button>
      </div>
    </section>
  )
}

const STATUS: Record<WebhookDeliveryItem['status'], string> = {
  delivered: 'bg-success',
  pending: 'bg-warning',
  failed: 'bg-destructive',
}

/** What was sent in the last 30 days (latest 50), with why one failed and Resend. */
function Deliveries({ webhookId }: { webhookId: string }) {
  const queryClient = useQueryClient()
  const { data: deliveries = [] } = useQuery(webhookDeliveriesQuery(webhookId))
  const resend = useMutation({
    mutationFn: (deliveryId: string) => resendDelivery(webhookId, deliveryId),
    onSuccess: () => {
      toast.success('Sent again')
      void queryClient.invalidateQueries({ queryKey: ['webhooks', webhookId, 'deliveries'] })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">Sent</h3>
      {deliveries.length === 0 ? (
        <p className="text-muted-foreground">Nothing yet. Send a test, or wait for the next event.</p>
      ) : (
        <SettingsBox className="divide-y">
          {deliveries.map((d) => (
            <div key={d.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className={cn('size-1.5 shrink-0 rounded-full', STATUS[d.status])} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-foreground">
                  {WEBHOOK_EVENTS[d.type as WebhookEvent] ?? d.type}
                  {d.messageId.startsWith('msg_test_') && <span className="text-muted-foreground"> · test</span>}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {d.status === 'delivered'
                    ? `Delivered${d.attempts > 1 ? ` after ${d.attempts} tries` : ''}`
                    : d.status === 'failed'
                      ? `Failed: ${d.error ?? 'no answer'}`
                      : d.nextAttemptAt
                        ? `${d.error ?? 'Failed'} · trying again ${formatDistanceToNowStrict(new Date(d.nextAttemptAt), { addSuffix: true })}`
                        : 'Sending…'}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {format(new Date(d.createdAt), 'd MMM, HH:mm')}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={resend.isPending || d.status === 'pending'}
                onClick={() => resend.mutate(d.id)}
              >
                Resend
              </Button>
            </div>
          ))}
        </SettingsBox>
      )}
    </section>
  )
}
