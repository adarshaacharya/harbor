import type { EmailInboxPublic, InboxItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Copy, ExternalLink, Mail, MessageCircle, Plus, Sparkles } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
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
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { channelMeta } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import { createWidgetInbox, disconnectInbox, inboxesQuery, updateInbox } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { EmailDialog } from './email-dialog'

const channelName: Record<InboxItem['channel'], string> = {
  whatsapp: 'WhatsApp Business',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'Email',
  widget: 'Website chat',
}

// In development the inbox UI runs on Vite, but the widget script and API are served by the server.
const serverOrigin = () => (import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin)

const embedSnippet = (key: string) => `<script src="${serverOrigin()}/widget.js" data-key="${key}" async></script>`

const copy = (text: string, label: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(`${label} copied`))

const COLS = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:grid-cols-[minmax(0,1fr)_120px_130px]'

export function SettingsChannels() {
  const { data: inboxes = [], isPending } = useQuery(inboxesQuery)
  const [creating, setCreating] = useState(false)
  const [connecting, setConnecting] = useState<MetaChannel | null>(null)
  const [connectingEmail, setConnectingEmail] = useState(false)
  const ability = useAbility()

  return (
    <ContentSection
      title="Channels"
      desc="Where customers reach you. Every channel lands in the same inbox, and you choose where the AI replies on its own."
      action={
        ability.can('create', 'Inbox') && (
          <Button onClick={() => setCreating(true)} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            Add website chat
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-48 w-full rounded-xl" />}
      {!isPending && (
        <SettingsBox>
          <div className={cn(COLS, 'h-8.5 bg-sidebar px-4 text-xs text-muted-foreground')}>
            <span>Channel</span>
            <span className="hidden text-end md:block">Chats, 30 days</span>
            <span className="text-end">AI replies</span>
          </div>
          {inboxes.map((inbox) => (
            <ChannelRow key={inbox.id} inbox={inbox} />
          ))}
          {META_CHANNELS.filter((ch) => !inboxes.some((i) => i.channel === ch)).map((ch) => (
            <ConnectRow key={ch} channel={ch} onConnect={() => setConnecting(ch)} />
          ))}
          {ability.can('create', 'Inbox') && (
            <div className="flex items-center gap-3 border-t px-4 py-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-input text-muted-foreground">
                <Mail className="size-4" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium text-foreground">
                  {inboxes.some((i) => i.channel === 'email') ? 'Another mailbox' : 'Email'}
                </span>
                <span className="text-xs text-muted-foreground">
                  Your shop mailbox on Gmail, Zoho or your own domain
                </span>
              </span>
              <Button variant="outline" size="sm" onClick={() => setConnectingEmail(true)}>
                Connect
              </Button>
            </div>
          )}
        </SettingsBox>
      )}
      <div className="flex gap-2.5 rounded-[10px] border border-ai-border bg-ai-soft p-3 text-foreground">
        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-ai" />
        <span className="text-pretty">
          With AI replies off, a teammate answers every message on that channel. Meta’s 24-hour window applies on
          WhatsApp, Instagram and Messenger.
        </span>
      </div>
      <CreateWidgetDialog open={creating} onOpenChange={setCreating} />
      <ConnectDialog channel={connecting} onClose={() => setConnecting(null)} />
      <EmailDialog open={connectingEmail} onOpenChange={setConnectingEmail} />
    </ContentSection>
  )
}

const META_CHANNELS = ['whatsapp', 'instagram', 'messenger'] as const
type MetaChannel = (typeof META_CHANNELS)[number]

const connectHint: Record<MetaChannel, string> = {
  whatsapp: 'Your WhatsApp Business number, through the WhatsApp Cloud API',
  instagram: 'Direct messages to your Instagram professional account',
  messenger: 'Messages to your Facebook Page',
}

function ConnectRow({ channel, onConnect }: { channel: MetaChannel; onConnect: () => void }) {
  const meta = channelMeta[channel]
  return (
    <div className="flex items-center gap-3 border-t px-4 py-3">
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-[9px] opacity-50', meta.className)}>
        <meta.icon className="size-4.25" strokeWidth={2.2} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-foreground">{channelName[channel]}</span>
        <span className="text-xs text-muted-foreground">{connectHint[channel]}</span>
      </span>
      <Button variant="outline" size="sm" onClick={onConnect}>
        Connect
      </Button>
    </div>
  )
}

/** Each Meta channel is set up in the shop's own Meta app; these are the exact steps and values to paste. */
const connectSteps: Record<MetaChannel, { env: string[]; fields: string; steps: string[] }> = {
  whatsapp: {
    env: ['META_APP_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_BUSINESS_ACCOUNT_ID'],
    fields: 'messages, message_template_status_update',
    steps: [
      'In your Meta app at developers.facebook.com, add the WhatsApp product and add your business number.',
      'Create a permanent access token for a system user with whatsapp_business_messaging and whatsapp_business_management.',
    ],
  },
  messenger: {
    env: ['META_APP_SECRET', 'MESSENGER_PAGE_ACCESS_TOKEN'],
    fields: 'messages, message_deliveries, message_reads, feed',
    steps: [
      'In your Meta app, add the Messenger product and connect your Facebook Page.',
      'Generate a Page access token for that Page (pages_messaging permission).',
    ],
  },
  instagram: {
    env: ['META_APP_SECRET', 'INSTAGRAM_ACCESS_TOKEN', 'PUBLIC_URL'],
    fields: 'messages, messaging_seen, comments',
    steps: [
      'Make your Instagram a professional account and link it to your Facebook Page.',
      'In your Meta app, add Instagram messaging and generate a token with instagram_manage_messages. PUBLIC_URL must be this server’s public address so photos can be sent.',
    ],
  },
}

function ConnectDialog({ channel, onClose }: { channel: MetaChannel | null; onClose: () => void }) {
  const info = channel ? connectSteps[channel] : null
  const url = channel ? `${serverOrigin()}/webhooks/${channel}` : ''
  return (
    <Dialog open={Boolean(channel)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {channel && info && (
          <>
            <DialogHeader>
              <DialogTitle>Connect {channelName[channel]}</DialogTitle>
              <DialogDescription>
                Messages go straight from Meta to your server. Nothing passes through anyone else.
              </DialogDescription>
            </DialogHeader>
            <ol className="flex list-decimal flex-col gap-3 ps-5 text-[13px] marker:text-muted-foreground">
              {info.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
              <li>
                Add these to the server’s <code className="font-mono text-xs">.env</code> and restart:
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  {info.env.map((name) => (
                    <code key={name} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {name}
                    </code>
                  ))}
                </span>
              </li>
              <li>
                In Webhooks, use this callback URL with your{' '}
                <code className="font-mono text-xs">META_VERIFY_TOKEN</code> as the verify token, and subscribe to{' '}
                <span className="font-medium">{info.fields}</span>:
                <span className="mt-1.5 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-xs">{url}</code>
                  <Button size="sm" variant="outline" onClick={() => copy(url, 'Callback URL')}>
                    <Copy data-icon="inline-start" />
                    Copy
                  </Button>
                </span>
                {/localhost|127\.0\.0\.1/.test(url) && (
                  <span className="mt-1.5 block text-xs text-muted-foreground">
                    Meta cannot reach localhost. Use your public address, or a tunnel such as Cloudflare Tunnel.
                  </span>
                )}
              </li>
              <li>Send yourself a test message. The channel appears here as soon as the first one arrives.</li>
            </ol>
            <DialogFooter>
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChannelRow({ inbox }: { inbox: InboxItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Inbox')
  const meta = channelMeta[inbox.channel]
  const isWidget = inbox.channel === 'widget'
  const color = typeof inbox.config.color === 'string' ? inbox.config.color : '#D4441F'
  const greeting = typeof inbox.config.greeting === 'string' ? inbox.config.greeting : null
  const toggle = useMutation({
    mutationFn: (aiEnabled: boolean) => updateInbox(inbox.id, { aiEnabled }),
    onSuccess: (saved) => {
      toast.success(`AI replies ${saved.aiEnabled ? 'on' : 'off'} for ${saved.name}`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const on = toggle.isPending ? Boolean(toggle.variables) : inbox.aiEnabled
  const email = inbox.channel === 'email' ? (inbox.config as EmailInboxPublic & { connected?: boolean }) : null
  const [editingEmail, setEditingEmail] = useState(false)
  const disconnect = useMutation({
    mutationFn: () => disconnectInbox(inbox.id),
    onSuccess: () => {
      toast.success('Mailbox disconnected. Its conversations are kept.')
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
    },
  })
  const lastMessage = inbox.lastMessageAt
    ? `last message ${formatDistanceToNowStrict(new Date(inbox.lastMessageAt), { addSuffix: true })}`
    : 'no messages yet'
  const health: { tone: 'ok' | 'off' | 'error'; text: string } = !email
    ? { tone: 'ok', text: `${isWidget ? 'Live' : 'Connected'} · ${lastMessage}` }
    : !email.connected
      ? { tone: 'off', text: 'Disconnected · not checking mail' }
      : email.lastError
        ? { tone: 'error', text: email.lastError }
        : {
            tone: 'ok',
            text: email.lastCheckedAt
              ? `Checked ${formatDistanceToNowStrict(new Date(email.lastCheckedAt), { addSuffix: true })} · ${lastMessage}`
              : 'Connected · first check within a minute',
          }

  return (
    <div className="border-t">
      <div className={cn(COLS, 'px-4 py-3.5')}>
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-[9px]', meta.className)}>
            <meta.icon className="size-4.25" strokeWidth={2.2} />
          </span>
          <div className="flex min-w-0 flex-col">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 md:flex-nowrap">
              <span className="font-medium whitespace-nowrap text-foreground">{channelName[inbox.channel]}</span>
              <span className="truncate text-muted-foreground">
                {isWidget ? inbox.name : inbox.name || inbox.externalAccountId}
              </span>
            </div>
            <span
              className={cn(
                'flex items-center gap-1.5 text-xs',
                health.tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  health.tone === 'ok' && 'bg-success',
                  health.tone === 'off' && 'bg-muted-foreground/50',
                  health.tone === 'error' && 'bg-destructive',
                )}
              />
              <span className="truncate">{health.text}</span>
            </span>
          </div>
        </div>
        <span className="hidden text-end text-foreground tabular-nums md:block">{inbox.chats30d}</span>
        <div className="flex items-center justify-end gap-2">
          <span aria-hidden="true" className={cn('text-xs font-medium', on ? 'text-ai' : 'text-muted-foreground')}>
            {on ? 'On' : 'Off'}
          </span>
          <Switch
            checked={on}
            disabled={!canEdit || toggle.isPending}
            onCheckedChange={(value) => toggle.mutate(value)}
            aria-label={`AI replies on ${channelName[inbox.channel]} ${inbox.name}`}
            className="data-[state=checked]:bg-ai"
          />
        </div>
      </div>
      {email && canEdit && (
        <div className="flex flex-wrap gap-2 px-4 pb-3.5 md:ps-16">
          <Button variant="outline" size="sm" onClick={() => setEditingEmail(true)}>
            {email.connected ? 'Mailbox settings' : 'Reconnect'}
          </Button>
          {email.connected && (
            <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              Disconnect
            </Button>
          )}
          <EmailDialog open={editingEmail} onOpenChange={setEditingEmail} existing={email} />
        </div>
      )}
      {isWidget && (
        <div className="grid gap-4 px-4 pb-4 md:grid-cols-[minmax(0,1fr)_240px] md:ps-16">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-muted-foreground">
              Paste this before <code className="font-mono text-xs">&lt;/body&gt;</code> on your website:
            </span>
            <pre className="rounded-lg bg-muted px-3 py-2.5 font-mono text-xs break-all whitespace-pre-wrap text-foreground">
              {embedSnippet(inbox.externalAccountId)}
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => copy(embedSnippet(inbox.externalAccountId), 'Snippet')}>
                <Copy data-icon="inline-start" />
                Copy snippet
              </Button>
              <Button variant="outline" asChild>
                <a
                  href={`${serverOrigin()}/widget-demo?key=${inbox.externalAccountId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink data-icon="inline-start" />
                  Open test page
                </a>
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2 rounded-[10px] border bg-sidebar p-3">
            <span className="text-xs text-muted-foreground">Visitors see</span>
            {greeting && (
              <span className="self-start rounded-[12px_12px_12px_4px] border bg-background px-2.75 py-2 text-foreground">
                {greeting}
              </span>
            )}
            <span className="mt-auto flex items-center gap-2">
              <span
                className="flex size-7 items-center justify-center rounded-full text-white"
                style={{ backgroundColor: color }}
              >
                <MessageCircle className="size-3.5" />
              </span>
              <span className="font-mono text-xs text-muted-foreground">{color}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

function CreateWidgetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ name: '', greeting: 'Hi! How can we help you today?', color: '#D4441F' })

  const create = useMutation({
    mutationFn: () => createWidgetInbox(form),
    onSuccess: (inbox) => {
      toast.success(`Created ${inbox.name}`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      onOpenChange(false)
      setForm((f) => ({ ...f, name: '' }))
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Add website chat</DialogTitle>
            <DialogDescription>
              A chat bubble for your website. Visitors' messages land in this inbox.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="w-name">Name shown to visitors</FieldLabel>
              <Input
                id="w-name"
                required
                placeholder="e.g. Kathmandu Kurta House"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="w-greeting">Greeting</FieldLabel>
              <Textarea
                id="w-greeting"
                rows={2}
                value={form.greeting}
                onChange={(e) => setForm((f) => ({ ...f, greeting: e.target.value }))}
              />
              <FieldDescription>The first message visitors see.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="w-color">Colour</FieldLabel>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Pick a colour"
                  value={form.color}
                  onChange={(e) => setForm((f) => ({ ...f, color: e.target.value.toUpperCase() }))}
                  className="h-9 w-12 cursor-pointer rounded-md border bg-transparent"
                />
                <Input
                  id="w-color"
                  value={form.color}
                  onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                  className="w-32 font-mono"
                />
              </div>
            </Field>
          </FieldGroup>
          {create.error && <p className="text-sm text-destructive">{create.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Spinner data-icon="inline-start" />}
              Create widget
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
