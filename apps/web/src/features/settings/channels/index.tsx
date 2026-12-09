import {
  connectMetaBody,
  createWidgetInboxBody,
  type EmailInboxPublic,
  type InboxItem,
  type MetaInboxPublic,
  WHATSAPP_QUALITY,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Copy, ExternalLink, type LucideIcon, Mail, MessageCircle, Pencil } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { channelMeta } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import {
  aiSettingsQuery,
  connectMeta,
  createWidgetInbox,
  disconnectInbox,
  inboxesQuery,
  metaAppQuery,
  updateAiSettings,
  updateInbox,
  updateWidgetInbox,
} from '@/lib/api'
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

const COLS = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:grid-cols-[minmax(0,1fr)_100px_auto]'

export function SettingsChannels() {
  return (
    <ContentSection
      title="Channels"
      desc="Where customers reach you. All of them land in one inbox; choose how the AI replies on each."
    >
      <AiPause />
      <ChannelList />
    </ContentSection>
  )
}

/**
 * The one switch that stops the AI on every channel at once, e.g. during a sale the team handles by hand. Each
 * channel's Off / Drafts / Auto stays as it was for when it's back on.
 */
function AiPause() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: settings } = useQuery(aiSettingsQuery)
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateAiSettings({ enabled }),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success(next.enabled ? 'AI is back on' : 'AI paused on every channel')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!settings) return null
  const on = toggle.isPending ? Boolean(toggle.variables) : settings.enabled
  return (
    <SettingsBox className={cn(!on && 'border-warning/40 bg-warning/6')}>
      <div className="flex items-center gap-4 px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 font-medium text-foreground">
            <span className={cn('size-2 rounded-full', on ? 'bg-success' : 'bg-warning')} />
            {on ? 'AI is on' : 'AI is paused everywhere'}
          </span>
          <span className="text-muted-foreground">
            {on
              ? 'It follows each channel’s setting below.'
              : 'Your team answers every chat until you turn it back on.'}
          </span>
        </div>
        <Switch
          aria-label="AI on"
          checked={on}
          disabled={!canEdit || toggle.isPending}
          onCheckedChange={(value) => toggle.mutate(value)}
        />
      </div>
    </SettingsBox>
  )
}

/**
 * Connected channels and the ones still to connect, with their connect dialogs. Also used in setup, where
 * `quickFirst` lists the ones that need no approval (website chat, email) ahead of the Meta channels.
 */
export function ChannelList({ quickFirst = false }: { quickFirst?: boolean }) {
  const { data: inboxes = [], isPending } = useQuery(inboxesQuery)
  const [creating, setCreating] = useState(false)
  const [connecting, setConnecting] = useState<{ channel: MetaChannel; accountId?: string } | null>(null)
  const [connectingEmail, setConnectingEmail] = useState(false)
  const ability = useAbility()
  const { data: settings } = useQuery(aiSettingsQuery)
  const paused = settings ? !settings.enabled : false

  if (isPending) return <Skeleton className="h-48 w-full rounded-xl" />
  const meta = META_CHANNELS.filter((ch) => !inboxes.some((i) => i.channel === ch)).map((ch) => (
    <ConnectRow key={ch} channel={ch} onConnect={() => setConnecting({ channel: ch })} />
  ))
  const website = (
    <AddRow
      key="widget"
      icon={MessageCircle}
      title={inboxes.some((i) => i.channel === 'widget') ? 'Another website chat' : 'Website chat'}
      hint="A chat bubble on your website. Ready in a minute, no approval needed"
      onAdd={() => setCreating(true)}
    />
  )
  const email = (
    <AddRow
      key="email"
      icon={Mail}
      title={inboxes.some((i) => i.channel === 'email') ? 'Another mailbox' : 'Email'}
      hint="Your shop mailbox on Gmail, Zoho or your own domain"
      onAdd={() => setConnectingEmail(true)}
    />
  )
  const quick = ability.can('create', 'Inbox') ? (quickFirst ? [website, email] : [email, website]) : []
  return (
    <>
      <SettingsBox>
        <div className={cn(COLS, 'h-8.5 bg-sidebar px-4 text-xs text-muted-foreground')}>
          <span>Channel</span>
          <span className="hidden text-end md:block">Chats, 30 days</span>
          <span className="text-end">AI</span>
        </div>
        {inboxes.map((inbox) => (
          <ChannelRow
            key={inbox.id}
            inbox={inbox}
            paused={paused}
            onConnect={(channel) => setConnecting({ channel, accountId: inbox.externalAccountId })}
          />
        ))}
        {quickFirst ? [...quick, ...meta] : [...meta, ...quick]}
      </SettingsBox>
      <WidgetDialog open={creating} onOpenChange={setCreating} />
      <ConnectDialog target={connecting} onClose={() => setConnecting(null)} />
      <EmailDialog open={connectingEmail} onOpenChange={setConnectingEmail} />
    </>
  )
}

function AddRow({
  icon: Icon,
  title,
  hint,
  onAdd,
}: {
  icon: LucideIcon
  title: string
  hint: string
  onAdd: () => void
}) {
  return (
    <div className="flex items-center gap-3 border-t px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-input text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      <Button variant="outline" size="sm" onClick={onAdd}>
        Connect
      </Button>
    </div>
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
const connectSteps: Record<MetaChannel, { idLabel: string; idHelp: string; fields: string; steps: string[] }> = {
  whatsapp: {
    idLabel: 'Phone number ID',
    idHelp: 'In your Meta app: WhatsApp → API Setup, under your number. Not the phone number itself.',
    fields: 'messages, message_template_status_update',
    steps: [
      'In your Meta app at developers.facebook.com, add the WhatsApp product and add your business number.',
      'In Business Settings → System users, create a permanent token with whatsapp_business_messaging and whatsapp_business_management.',
    ],
  },
  messenger: {
    idLabel: 'Facebook Page ID',
    idHelp: 'On your Page: About → Page transparency, or in the Meta app under Messenger.',
    fields: 'messages, message_deliveries, message_reads, feed',
    steps: [
      'In your Meta app, add the Messenger product and connect your Facebook Page.',
      'Generate a Page access token for that Page (pages_messaging permission).',
    ],
  },
  instagram: {
    idLabel: 'Instagram account ID',
    idHelp: 'In the Meta app under Instagram → API setup. The number, not your @username.',
    fields: 'messages, messaging_seen, comments',
    steps: [
      'Make your Instagram a professional account and link it to your Facebook Page.',
      'In your Meta app, add Instagram messaging and generate a token with instagram_manage_messages.',
    ],
  },
}

/** The shop's webhook address and verify token, each with a copy button, to paste into the Meta app. */
function WebhookRows({ url, verifyToken }: { url: string; verifyToken?: string }) {
  return [
    { label: 'Callback URL', value: url },
    { label: 'Verify token', value: verifyToken ?? '' },
  ].map((row) => (
    <span key={row.label} className="mt-1.5 flex items-center gap-2">
      <code title={row.label} className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-xs">
        {row.value}
      </code>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!verifyToken}
        onClick={() => copy(row.value, row.label)}
      >
        <Copy data-icon="inline-start" />
        Copy
      </Button>
    </span>
  ))
}

function ConnectDialog({
  target,
  onClose,
}: {
  target: { channel: MetaChannel; accountId?: string } | null
  onClose: () => void
}) {
  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {/* Mounted per opening: a fresh form each time, with the account filled in when updating its token. */}
        {target && <ConnectForm target={target} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

// The server's rules for the account fields; the channel comes from the row that was clicked.
const connectForm = z.object({
  accountId: connectMetaBody.shape.accountId,
  accessToken: connectMetaBody.shape.accessToken,
  appSecret: connectMetaBody.shape.appSecret.unwrap(),
  // Optional: empty, or the server's rule.
  businessAccountId: connectMetaBody.shape.businessAccountId.options[0].unwrap().or(z.literal('')),
})

function ConnectForm({
  target,
  onClose,
}: {
  target: { channel: MetaChannel; accountId?: string }
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const { channel } = target
  const info = connectSteps[channel]
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  // Reconnecting an account: its saved token can be shown, like any saved key.
  const saved = target.accountId
    ? inboxes.find((i) => i.channel === channel && i.externalAccountId === target.accountId)
    : undefined
  const savedHint = saved && (saved.config as MetaInboxPublic).tokenHint
  const [editingToken, setEditingToken] = useState(false)
  // The shop's own webhook address and verify token; its app secret is asked for once, then shared by its channels.
  const { data: metaApp } = useQuery(metaAppQuery)
  const [editingSecret, setEditingSecret] = useState(false)
  const url = `${serverOrigin()}/webhooks/${channel}/${metaApp?.webhookKey ?? ''}`
  const connect = useMutation({
    mutationFn: connectMeta,
    onSuccess: (inbox) => {
      toast.success(`${channelName[inbox.channel]} connected: ${inbox.name}`)
      // Also refreshes the Meta app, whose secret may just have been saved.
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      onClose()
    },
  })
  const form = useAppForm({
    defaultValues: { accountId: target.accountId ?? '', accessToken: '', appSecret: '', businessAccountId: '' },
    validators: { onChange: connectForm },
    onSubmit: ({ value }) =>
      connect.mutateAsync({
        channel,
        accountId: value.accountId.trim(),
        accessToken: value.accessToken.trim(),
        appSecret: value.appSecret.trim(),
        businessAccountId: value.businessAccountId.trim(),
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex min-w-0 flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{target.accountId ? 'Update access token' : `Connect ${channelName[channel]}`}</DialogTitle>
          <DialogDescription>
            This shop’s own account and token. Messages go straight between Meta and your server, and the token is
            stored encrypted.
          </DialogDescription>
        </DialogHeader>
        {!target.accountId && (
          <ol className="flex list-decimal flex-col gap-3 ps-5 text-[13px] marker:text-muted-foreground">
            {info.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
            <li>
              In Webhooks, use this callback URL and verify token, and subscribe to{' '}
              <span className="font-medium">{info.fields}</span>:
              <WebhookRows url={url} verifyToken={metaApp?.verifyToken} />
              {/localhost|127\.0\.0\.1/.test(url) && (
                <span className="mt-1.5 block text-xs text-muted-foreground">
                  Meta cannot reach localhost. Use your public address, or a tunnel such as Cloudflare Tunnel.
                </span>
              )}
            </li>
          </ol>
        )}
        {target.accountId && (
          <div className="flex min-w-0 flex-col gap-1.5 text-[13px]">
            <Label>Webhook</Label>
            <span className="text-muted-foreground">The callback URL and verify token for your Meta app.</span>
            <WebhookRows url={url} verifyToken={metaApp?.verifyToken} />
          </div>
        )}
        <FieldGroup>
          <form.AppField name="accountId">
            {(field) => (
              <field.TextField
                label={info.idLabel}
                inputMode="numeric"
                readOnly={Boolean(target.accountId)}
                description={info.idHelp}
              />
            )}
          </form.AppField>
          {saved && savedHint && !editingToken ? (
            <div className="flex flex-col gap-1.5">
              <Label>Access token</Label>
              <SecretValue
                secret={{ name: 'inbox.token', id: saved.id }}
                hint={savedHint}
                label="access token"
                onEdit={(current) => {
                  form.setFieldValue('accessToken', current)
                  setEditingToken(true)
                }}
              />
            </div>
          ) : (
            <form.AppField name="accessToken">
              {(field) => (
                <field.PasswordField
                  label="Access token"
                  autoComplete="off"
                  description="Checked with Meta before it is saved."
                />
              )}
            </form.AppField>
          )}
          {metaApp?.secretHint && !editingSecret ? (
            <div className="flex flex-col gap-1.5">
              <Label>App secret</Label>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">Saved, ending {metaApp.secretHint}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditingSecret(true)}>
                  Change
                </Button>
              </div>
            </div>
          ) : (
            <form.AppField name="appSecret">
              {(field) => (
                <field.PasswordField
                  label="App secret"
                  autoComplete="off"
                  description="In your Meta app under App settings → Basic. Checks that messages really come from Meta."
                />
              )}
            </form.AppField>
          )}
          {channel === 'whatsapp' && (
            <form.AppField name="businessAccountId">
              {(field) => (
                <field.TextField
                  label="WhatsApp Business Account ID"
                  inputMode="numeric"
                  description="Needed for templates and broadcasts. Shown on the same API Setup page."
                />
              )}
            </form.AppField>
          )}
        </FieldGroup>
        <form.FormError error={connect.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <form.SubmitButton>{target.accountId ? 'Save token' : 'Connect'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

type AiMode = 'off' | 'drafts' | 'auto'

const AI_MODES: Record<AiMode, { label: string; hint: string; done: string }> = {
  off: { label: 'Off', hint: 'Your team answers every message here', done: 'AI off' },
  drafts: { label: 'Drafts', hint: 'The AI writes each reply; a teammate sends it', done: 'AI drafts replies' },
  auto: { label: 'Auto', hint: 'The AI replies on its own', done: 'AI replies on its own' },
}

const modeOf = (inbox: InboxItem): AiMode => (!inbox.aiEnabled ? 'off' : inbox.aiDrafts ? 'drafts' : 'auto')

/** Off · Drafts · Auto for one channel: whether the sales agent answers there. */
export function AiModeSwitch({ inbox, paused, className }: { inbox: InboxItem; paused?: boolean; className?: string }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Inbox')
  const setMode = useMutation({
    mutationFn: (mode: AiMode) => updateInbox(inbox.id, { aiEnabled: mode !== 'off', aiDrafts: mode === 'drafts' }),
    onSuccess: (_saved, mode) => {
      toast.success(`${inbox.name}: ${AI_MODES[mode].done}`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      void queryClient.invalidateQueries({ queryKey: ['agents'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const mode: AiMode = setMode.isPending && setMode.variables ? setMode.variables : modeOf(inbox)
  return (
    <fieldset
      aria-label={`AI on ${channelName[inbox.channel]} ${inbox.name}`}
      className={cn('flex rounded-lg bg-muted p-0.5', paused && 'opacity-50', className)}
    >
      {(Object.keys(AI_MODES) as AiMode[]).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          title={AI_MODES[m].hint}
          disabled={!canEdit || setMode.isPending}
          onClick={() => mode !== m && setMode.mutate(m)}
          className={cn(
            'h-6.5 rounded-md px-2.5 text-xs font-medium transition-colors',
            mode === m
              ? cn('bg-background shadow-xs', 'text-foreground')
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {AI_MODES[m].label}
        </button>
      ))}
    </fieldset>
  )
}

function ChannelRow({
  inbox,
  onConnect,
  paused,
}: {
  inbox: InboxItem
  onConnect: (channel: MetaChannel) => void
  /** The AI is paused everywhere, so the channel's mode doesn't apply for now. */
  paused: boolean
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Inbox')
  const meta = channelMeta[inbox.channel]
  const isWidget = inbox.channel === 'widget'
  const color = typeof inbox.config.color === 'string' ? inbox.config.color : '#D4441F'
  const greeting = typeof inbox.config.greeting === 'string' ? inbox.config.greeting : null
  const email = inbox.channel === 'email' ? (inbox.config as EmailInboxPublic & { connected?: boolean }) : null
  const metaAccount = (META_CHANNELS as readonly string[]).includes(inbox.channel)
    ? (inbox.config as MetaInboxPublic)
    : null
  const [editingEmail, setEditingEmail] = useState(false)
  const [editingWidget, setEditingWidget] = useState(false)
  const disconnect = useMutation({
    mutationFn: () => disconnectInbox(inbox.id),
    onSuccess: () => {
      toast.success(`${email ? 'Mailbox' : channelName[inbox.channel]} disconnected. Its conversations are kept.`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
    },
  })
  const lastMessage = inbox.lastMessageAt
    ? `last message ${formatDistanceToNowStrict(new Date(inbox.lastMessageAt), { addSuffix: true })}`
    : 'no messages yet'
  const health: { tone: 'ok' | 'off' | 'error'; text: string } = metaAccount
    ? inbox.problem
      ? { tone: 'error', text: `Can’t send · ${inbox.problem}` }
      : metaAccount.health?.quality === 'RED' || metaAccount.health?.status === 'FLAGGED'
        ? { tone: 'error', text: 'Low quality: WhatsApp may limit or block this number. Send fewer broadcasts.' }
        : metaAccount.connected
          ? {
              tone: 'ok',
              text: [
                'Connected',
                metaAccount.health && `quality ${WHATSAPP_QUALITY[metaAccount.health.quality]}`,
                metaAccount.health?.dailyLimit && `${metaAccount.health.dailyLimit.toLocaleString()} new chats a day`,
                `token …${metaAccount.tokenHint}`,
                lastMessage,
              ]
                .filter(Boolean)
                .join(' · '),
            }
          : { tone: 'error', text: 'No access token: replies cannot be sent' }
    : !email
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
        <AiModeSwitch inbox={inbox} paused={paused} className="justify-self-end" />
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
          <EmailDialog open={editingEmail} onOpenChange={setEditingEmail} existing={email} inboxId={inbox.id} />
        </div>
      )}
      {metaAccount && canEdit && (
        <div className="flex flex-wrap gap-2 px-4 pb-3.5 md:ps-16">
          <Button
            variant={inbox.problem ? 'default' : 'outline'}
            size="sm"
            onClick={() => onConnect(inbox.channel as MetaChannel)}
          >
            {metaAccount.connected ? 'Update token' : 'Add access token'}
          </Button>
          {metaAccount.connected && (
            <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              Disconnect
            </Button>
          )}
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
              {canEdit && (
                <Button variant="outline" onClick={() => setEditingWidget(true)}>
                  <Pencil data-icon="inline-start" />
                  Edit
                </Button>
              )}
            </div>
            <WidgetDialog open={editingWidget} onOpenChange={setEditingWidget} existing={inbox} />
            <span className="text-xs text-muted-foreground">
              On WordPress or WooCommerce,{' '}
              <a
                className="underline underline-offset-2"
                href={`/widget-wordpress.zip?key=${inbox.externalAccountId}`}
                download
              >
                download the plugin
              </a>{' '}
              and upload it in Plugins → Add New. No code to paste.
            </span>
            {/* Shopify closed new script tags in Oct 2026 and Wix has no install API, so these are pasted by hand. */}
            <span className="text-xs text-muted-foreground">
              On Shopify, paste it in Online Store → Themes → Edit code → theme.liquid. On Wix, in Settings → Custom
              code, placed in Body – end.
            </span>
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

// The server's rules without its defaults: the form always holds a greeting and colour.
const widgetForm = z.object({
  name: createWidgetInboxBody.shape.name,
  greeting: createWidgetInboxBody.shape.greeting.unwrap(),
  color: createWidgetInboxBody.shape.color.unwrap(),
  askFirst: z.boolean(),
  countVisits: z.boolean(),
})

/** Adds a website chat, or changes one (`existing`): the key, and so the pasted snippet, stays the same. */
function WidgetDialog({
  open,
  onOpenChange,
  existing,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing?: InboxItem
}) {
  const queryClient = useQueryClient()
  const config = existing?.config ?? {}

  const save = useMutation({
    mutationFn: (body: z.infer<typeof widgetForm>) =>
      existing ? updateWidgetInbox(existing.id, body) : createWidgetInbox(body),
    onSuccess: (inbox) => {
      toast.success(existing ? 'Saved. Visitors see it on their next page.' : `Created ${inbox.name}`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      onOpenChange(false)
      // Greeting and colour stay as they were for the next widget.
      if (!existing) form.reset({ ...form.state.values, name: '' }, { keepDefaultValues: true })
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: existing?.name ?? '',
      greeting: typeof config.greeting === 'string' ? config.greeting : 'Hi! How can we help you today?',
      color: typeof config.color === 'string' ? config.color : '#D4441F',
      askFirst: config.askFirst === true,
      countVisits: config.countVisits !== false,
    },
    validators: { onChange: widgetForm },
    onSubmit: ({ value }) => save.mutateAsync({ ...value, name: value.name.trim(), greeting: value.greeting.trim() }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>{existing ? 'Website chat' : 'Add website chat'}</DialogTitle>
              {!existing && (
                <DialogDescription>
                  A chat bubble for your website. Visitors' messages land in this inbox.
                </DialogDescription>
              )}
            </DialogHeader>
            <FieldGroup>
              <form.AppField name="name">
                {(field) => (
                  <field.TextField label="Name shown to visitors" maxLength={80} placeholder="e.g. Your shop name" />
                )}
              </form.AppField>
              <form.AppField name="greeting">
                {(field) => (
                  <field.TextareaField
                    label="Greeting"
                    rows={2}
                    maxLength={300}
                    description="The first message visitors see."
                  />
                )}
              </form.AppField>
              <form.Field name="color">
                {(field) => {
                  const invalid =
                    (field.state.meta.isBlurred || field.form.state.submissionAttempts > 0) && !field.state.meta.isValid
                  return (
                    <Field data-invalid={invalid}>
                      <FieldLabel htmlFor="w-color">Colour</FieldLabel>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          aria-label="Pick a colour"
                          value={/^#[0-9a-fA-F]{6}$/.test(field.state.value) ? field.state.value : '#000000'}
                          onChange={(e) => field.handleChange(e.target.value.toUpperCase())}
                          onBlur={field.handleBlur}
                          className="h-9 w-12 cursor-pointer rounded-md border bg-transparent"
                        />
                        <Input
                          id="w-color"
                          name={field.name}
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value.trim())}
                          onBlur={field.handleBlur}
                          aria-invalid={invalid}
                          className="w-32 font-mono"
                        />
                      </div>
                      {invalid && <FieldError errors={field.state.meta.errors} />}
                    </Field>
                  )
                }}
              </form.Field>
              <form.AppField name="askFirst">
                {(field) => (
                  <field.SwitchField
                    label="Ask name and phone or email first"
                    description="So you can reach them after they leave."
                  />
                )}
              </form.AppField>
              <form.AppField name="countVisits">
                {(field) => (
                  <field.SwitchField
                    label="Count visits and sales"
                    description="Anonymous. Shows who bought after chatting, in Reports."
                  />
                )}
              </form.AppField>
            </FieldGroup>
            <form.FormError error={save.error} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <form.SubmitButton>{existing ? 'Save' : 'Create widget'}</form.SubmitButton>
            </DialogFooter>
          </form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
