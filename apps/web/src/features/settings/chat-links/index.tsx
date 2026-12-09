import { type ChatLinkItem, chatLinkBody, formatMoney } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Copy, Link2, Plus, QrCode, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { LinkQr } from '@/components/link-qr'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { chatLinksQuery, createChatLink, deleteChatLink, workspaceQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'

/**
 * WhatsApp links for a story, a flyer, a bio or an ad (Spur's, Kosmc's): each opens a chat with a message ready,
 * and the chats and sales it brings are counted.
 */
export function SettingsChatLinks() {
  const { data, isPending } = useQuery(chatLinksQuery)
  const { data: shop } = useQuery(workspaceQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const [adding, setAdding] = useState(false)
  const [qrFor, setQrFor] = useState<ChatLinkItem | null>(null)
  const links = data?.links ?? []
  return (
    <ContentSection
      title="Chat links"
      desc="Put one in a story, a flyer or your bio. You see the chats and sales each brings."
      action={
        canManage && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            New link
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-32 w-full" />}
      {data && !data.whatsapp && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-[13px] text-muted-foreground">
          Connect WhatsApp in{' '}
          <Link to="/settings/channels" className="underline">
            Channels
          </Link>{' '}
          to get the links.
        </p>
      )}
      {!isPending && links.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Link2 />
            </EmptyMedia>
            <EmptyTitle>No links yet</EmptyTitle>
            <EmptyDescription>Add one like “Instagram bio” or “Dashain flyer”.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {links.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              currency={shop?.currency ?? 'USD'}
              canManage={canManage}
              onQr={() => setQrFor(link)}
            />
          ))}
        </ul>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md">{adding && <LinkForm onDone={() => setAdding(false)} />}</DialogContent>
      </Dialog>
      <Dialog open={qrFor !== null} onOpenChange={(open) => !open && setQrFor(null)}>
        <DialogContent className="sm:max-w-xs">
          {qrFor?.url && <LinkQr name={qrFor.name} url={qrFor.url} />}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function LinkRow({
  link,
  currency,
  canManage,
  onQr,
}: {
  link: ChatLinkItem
  currency: string
  canManage: boolean
  onQr: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => deleteChatLink(link.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: chatLinksQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const copy = () => {
    if (!link.url) return
    void navigator.clipboard.writeText(link.url).then(() => toast.success('Link copied'))
  }
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{link.name}</span>
        <span className="truncate text-xs text-muted-foreground">“{link.message}”</span>
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {link.chats} {link.chats === 1 ? 'chat' : 'chats'} · {link.orders} {link.orders === 1 ? 'order' : 'orders'}
        {link.sales > 0 ? ` · ${formatMoney(link.sales, currency)}` : ''}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={`QR code for ${link.name}`}
        disabled={!link.url}
        onClick={onQr}
      >
        <QrCode />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label={`Copy ${link.name} link`} disabled={!link.url} onClick={copy}>
        <Copy />
      </Button>
      {canManage && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Delete ${link.name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          <Trash2 />
        </Button>
      )}
    </li>
  )
}

function LinkForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: createChatLink,
    onSuccess: (made) => {
      toast.success(`Added ${made.name}`)
      void queryClient.invalidateQueries({ queryKey: chatLinksQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: { name: '', message: 'Hi! I saw your post and want to know more.' },
    validators: { onChange: chatLinkBody },
    onSubmit: ({ value }) => save.mutateAsync(value),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">New chat link</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">
            {(f) => <f.TextField label="Name" maxLength={80} placeholder="Instagram bio" />}
          </form.AppField>
          <form.AppField name="message">
            {(f) => <f.TextField label="First message" maxLength={300} description="The customer can change it." />}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">Add link</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
