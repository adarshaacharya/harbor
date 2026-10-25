import type { InboxItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Code2, Copy, Globe, MessageCircle, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { createWidgetInbox, inboxesQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'

const channelLabel: Record<InboxItem['channel'], string> = {
  whatsapp: 'WhatsApp',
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

export function SettingsChannels() {
  const { data: inboxes = [], isPending } = useQuery(inboxesQuery)
  const [creating, setCreating] = useState(false)
  const ability = useAbility()

  return (
    <ContentSection
      title="Channels"
      desc="Where customers reach you. Every channel lands in the same inbox."
      action={
        ability.can('create', 'Inbox') && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            Add website chat
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {isPending && <Skeleton className="h-32 w-full" />}

        {!isPending && inboxes.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageCircle />
              </EmptyMedia>
              <EmptyTitle>No channels yet</EmptyTitle>
              <EmptyDescription>
                Add a website chat widget, or connect WhatsApp in your Meta app. WhatsApp numbers appear here after
                their first message.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {inboxes.map((inbox) => (
          <ChannelCard key={inbox.id} inbox={inbox} />
        ))}

        <CreateWidgetDialog open={creating} onOpenChange={setCreating} />
      </div>
    </ContentSection>
  )
}

function ChannelCard({ inbox }: { inbox: InboxItem }) {
  const isWidget = inbox.channel === 'widget'
  const color = typeof inbox.config.color === 'string' ? inbox.config.color : undefined

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {isWidget ? <Globe className="size-4" /> : <MessageCircle className="size-4" />}
          {inbox.name}
        </CardTitle>
        <CardDescription>
          {channelLabel[inbox.channel]}
          {!isWidget && ` · ${inbox.externalAccountId}`}
        </CardDescription>
        <CardAction className="flex items-center gap-2">
          {color && <span className="size-4 rounded-full border" style={{ backgroundColor: color }} />}
          <Badge variant={inbox.aiEnabled ? 'ai' : 'muted'}>{inbox.aiEnabled ? 'AI on' : 'AI off'}</Badge>
        </CardAction>
      </CardHeader>
      {isWidget && (
        <CardContent className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            Paste this before <code>&lt;/body&gt;</code> on your website:
          </p>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
            <code>{embedSnippet(inbox.externalAccountId)}</code>
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => copy(embedSnippet(inbox.externalAccountId), 'Snippet')}>
              <Copy data-icon="inline-start" />
              Copy snippet
            </Button>
            <Button size="sm" variant="ghost" asChild>
              <a href={`${serverOrigin()}/widget-demo?key=${inbox.externalAccountId}`} target="_blank" rel="noreferrer">
                <Code2 data-icon="inline-start" />
                Open test page
              </a>
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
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
