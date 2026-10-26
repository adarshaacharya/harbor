import type { InboxItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Copy, ExternalLink, Mail, MessageCircle, Plus, Sparkles } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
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
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { channelMeta } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import { createWidgetInbox, inboxesQuery, updateInbox } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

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
          <div className="flex items-center gap-3 border-t bg-sidebar px-4 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-input text-muted-foreground">
              <Mail className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium text-foreground">Email</span>
              <span className="text-xs text-muted-foreground">
                Forward your shop email so those chats land here too
              </span>
            </span>
            <Badge variant="muted">Coming soon</Badge>
          </div>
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
    </ContentSection>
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
  const status = inbox.lastMessageAt
    ? `${isWidget ? 'Live' : 'Connected'} · last message ${formatDistanceToNowStrict(new Date(inbox.lastMessageAt), { addSuffix: true })}`
    : `${isWidget ? 'Live' : 'Connected'} · no messages yet`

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
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-success" />
              {status}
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
