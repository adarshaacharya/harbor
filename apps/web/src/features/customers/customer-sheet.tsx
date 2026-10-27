import type { ContactListItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessageSquare, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { contactQuery, deleteContact, updateContact } from '@/lib/api'
import { ContactAvatar, contactLabel } from '../inbox/channel'
import { CustomerPanel } from '../inbox/customer-panel'
import { PastChats } from '../inbox/past-chats'
import { LabelChip, LabelPicker, useLabelColors } from '../inbox/pickers'
import { CustomerOrders } from '../orders/customer-orders'
import { displayPhone } from './csv'
import { StageBadges } from './insights-card'

/** One customer: profile, labels, broadcast consent and orders. */
export function CustomerSheet({
  contactId,
  customer,
  onClose,
}: {
  contactId?: string
  customer?: ContactListItem
  onClose: () => void
}) {
  return (
    <Sheet open={Boolean(contactId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md">
        {contactId && <SheetBody contactId={contactId} customer={customer} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({
  contactId,
  customer,
  onClose,
}: {
  contactId: string
  customer?: ContactListItem
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const colorFor = useLabelColors()
  const { data: profile } = useQuery(contactQuery(contactId))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['contacts'] })
  const update = useMutation({
    mutationFn: (body: { labels?: string[]; optedOut?: boolean }) => updateContact(contactId, body),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteContact(contactId),
    onSuccess: () => {
      toast.success('Customer deleted')
      refresh()
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  const name = profile ? contactLabel(profile) : (customer?.name ?? 'Customer')
  const canUpdate = ability.can('update', 'Contact')
  const chatLabels = (customer?.labels ?? []).filter((l) => !profile?.labels.includes(l))

  return (
    <>
      <SheetHeader className="flex-row items-center gap-3 border-b p-4 pe-12">
        <ContactAvatar name={name} size="lg" />
        <div className="flex min-w-0 flex-col">
          <SheetTitle className="truncate text-base">{profile?.name ?? customer?.name ?? 'Unknown'}</SheetTitle>
          <SheetDescription className="truncate">
            {[displayPhone(profile?.phone ?? null), profile?.email].filter(Boolean).join(' · ') || 'No phone or email'}
          </SheetDescription>
          <StageBadges contactId={contactId} />
        </div>
      </SheetHeader>

      <div className="flex flex-col divide-y">
        {customer?.lastConversationId && (
          <div className="p-4">
            <Button asChild variant="outline" className="w-full">
              <Link to="/inbox/$conversationId" params={{ conversationId: customer.lastConversationId }}>
                <MessageSquare data-icon="inline-start" />
                Open chat
              </Link>
            </Button>
          </div>
        )}

        <CustomerPanel contactId={contactId} withHeader={false} />
        <CustomerOrders contactId={contactId} />
        <PastChats contactId={contactId} />
        <section className="flex flex-col gap-2 p-4" aria-label="Labels">
          <h3 className="text-[13px] font-semibold">Labels</h3>
          <div className="flex flex-wrap items-center gap-1">
            {profile?.labels.map((l) => (
              <LabelChip
                key={l}
                name={l}
                color={colorFor(l)}
                onRemove={
                  canUpdate ? () => update.mutate({ labels: profile.labels.filter((x) => x !== l) }) : undefined
                }
              />
            ))}
            {chatLabels.map((l) => (
              <LabelChip key={l} name={l} color={colorFor(l)} className="opacity-70" />
            ))}
            {canUpdate && profile && (
              <LabelPicker value={profile.labels} onChange={(labels) => update.mutate({ labels })}>
                <button
                  type="button"
                  aria-label="Add label"
                  className="inline-flex h-5 items-center gap-0.5 rounded-full border border-dashed px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-3" />
                  Add
                </button>
              </LabelPicker>
            )}
          </div>
          {chatLabels.length > 0 && (
            <p className="text-xs text-muted-foreground">Faded labels come from their chats.</p>
          )}
        </section>

        <section className="flex items-center gap-4 p-4" aria-label="Broadcasts">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[13px] font-semibold">Gets broadcasts</span>
            <span className="text-xs text-muted-foreground">
              {profile?.optedOut
                ? 'Opted out. They can reply START to rejoin.'
                : 'Replying STOP opts them out automatically.'}
            </span>
          </div>
          <Switch
            aria-label="Gets broadcasts"
            checked={profile ? !profile.optedOut : false}
            disabled={!canUpdate || !profile}
            onCheckedChange={(on) => update.mutate({ optedOut: !on })}
          />
        </section>

        {ability.can('delete', 'Contact') && (
          <div className="p-4">
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 data-icon="inline-start" />
              Delete customer
            </Button>
          </div>
        )}
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their chats and messages are deleted too. This cannot be undone. Customers with orders are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => remove.mutate()}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
