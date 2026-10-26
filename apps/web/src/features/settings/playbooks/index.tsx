import type { Playbook, PlaybookBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { MoreHorizontal, Pencil, Plus, Trash2, Workflow } from 'lucide-react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { deletePlaybook, playbooksQuery, savePlaybook } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

/** Starting points; the owner edits names to match their own team. */
const EXAMPLES: Omit<PlaybookBody, 'enabled'>[] = [
  {
    name: 'Wholesale enquiry',
    trigger: 'The customer asks about wholesale, bulk prices, or ordering more than 10 pieces.',
    instructions:
      'Ask how many pieces, which products and by when they need them. Add the label "wholesale". Leave a team note with the details and mention the owner. Tell the customer a teammate will send wholesale prices today.',
  },
  {
    name: 'Complaint or damaged item',
    trigger: 'The customer is unhappy, received a wrong or damaged item, or asks for a refund or exchange.',
    instructions:
      'Apologise once, ask for the order number and a photo of the item. Add the label "complaint". Hand over to a human with a one-line summary. Do not promise refunds yourself.',
  },
  {
    name: 'Big order',
    trigger: 'An order you place totals more than NPR 10,000.',
    instructions:
      'After placing it, leave a team note mentioning the owner so they confirm it quickly, and add the label "vip".',
  },
  {
    name: 'Out of stock request',
    trigger: 'The customer wants a product or size that is out of stock.',
    instructions:
      'Suggest the closest in-stock options. If they still want the original, add the label "restock-request", note the product and size in a team note, and schedule a follow-up in 3 days to check in.',
  },
]

export function SettingsPlaybooks() {
  const { data: items = [], isPending } = useQuery(playbooksQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<Playbook | Omit<PlaybookBody, 'enabled'> | 'new' | null>(null)
  const unused = EXAMPLES.filter((e) => !items.some((p) => p.name.toLowerCase() === e.name.toLowerCase()))

  return (
    <ContentSection
      title="Playbooks"
      desc="Tell the AI how your shop handles common situations, in plain words. It follows the one that fits each chat, using its tools to label, assign, note and follow up."
      action={
        canEdit && (
          <Button onClick={() => setEditing('new')} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New playbook
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40" />}
      {items.length > 0 && (
        <SettingsBox>
          {items.map((p) => (
            <PlaybookRow key={p.id} playbook={p} canEdit={canEdit} onEdit={() => setEditing(p)} />
          ))}
        </SettingsBox>
      )}
      {!isPending && canEdit && unused.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold text-foreground">
            {items.length ? 'More ideas' : 'Start from an example'}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {unused.map((e) => (
              <button
                key={e.name}
                type="button"
                onClick={() => setEditing(e)}
                className="flex flex-col gap-1 rounded-xl border border-dashed px-3.5 py-3 text-start transition-colors hover:bg-accent"
              >
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Plus className="size-3.5 text-muted-foreground" />
                  {e.name}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">When: {e.trigger}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Playbooks apply where the AI is answering. Try them in AI assistant → Try it: the steps it would take show
        there.
      </p>
      <PlaybookDialog value={editing} onClose={() => setEditing(null)} />
    </ContentSection>
  )
}

function PlaybookRow({ playbook, canEdit, onEdit }: { playbook: Playbook; canEdit: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const refetch = () => void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => savePlaybook({ ...playbook, enabled }, playbook.id),
    onSuccess: refetch,
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deletePlaybook(playbook.id),
    onSuccess: () => {
      toast.success(`Deleted ${playbook.name}`)
      refetch()
    },
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : playbook.enabled

  return (
    <div className={cn('flex items-start gap-3 border-b px-4 py-3.5 last:border-b-0', !enabled && 'bg-muted/40')}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-ai-soft text-ai">
        <Workflow className="size-4" />
      </span>
      <button
        type="button"
        onClick={onEdit}
        disabled={!canEdit}
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-start"
      >
        <span className={cn('font-medium', enabled ? 'text-foreground' : 'text-muted-foreground')}>
          {playbook.name}
        </span>
        <span className="line-clamp-2 text-xs text-muted-foreground">When: {playbook.trigger}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {playbook.runs.total
            ? `Followed ${playbook.runs.last7d} times this week · last ${formatDistanceToNowStrict(new Date(playbook.runs.lastAt ?? Date.now()), { addSuffix: true })}`
            : 'Not used yet'}
        </span>
      </button>
      <Switch
        aria-label={`Use ${playbook.name}`}
        checked={enabled}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Actions for ${playbook.name}`}
              className="size-7 text-muted-foreground"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

function PlaybookDialog({
  value,
  onClose,
}: {
  value: Playbook | Omit<PlaybookBody, 'enabled'> | 'new' | null
  onClose: () => void
}) {
  return (
    <Dialog open={value !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {value !== null && (
          <PlaybookForm
            key={typeof value === 'string' ? 'new' : 'id' in value ? value.id : value.name}
            value={value}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PlaybookForm({
  value,
  onDone,
}: {
  value: Playbook | Omit<PlaybookBody, 'enabled'> | 'new'
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const existing = typeof value === 'object' && 'id' in value ? value : undefined
  const start = typeof value === 'object' ? value : { name: '', trigger: '', instructions: '' }
  const [name, setName] = useState(start.name)
  const [trigger, setTrigger] = useState(start.trigger)
  const [instructions, setInstructions] = useState(start.instructions)
  const save = useMutation({
    mutationFn: () =>
      savePlaybook(
        {
          name: name.trim(),
          trigger: trigger.trim(),
          instructions: instructions.trim(),
          enabled: existing?.enabled ?? true,
        },
        existing?.id,
      ),
    onSuccess: () => {
      toast.success(existing ? 'Playbook saved' : 'Playbook added. The AI uses it from the next message.')
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onDone()
    },
  })
  const ready = name.trim() && trigger.trim().length >= 3 && instructions.trim().length >= 3

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        save.mutate()
      }}
      className="flex flex-col gap-5"
    >
      <DialogHeader>
        <DialogTitle>{existing ? 'Edit playbook' : 'New playbook'}</DialogTitle>
        <DialogDescription>Write it like you would brief a new shop assistant.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="pb-name">Name</FieldLabel>
        <Input
          id="pb-name"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Wholesale enquiry"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="pb-when">When</FieldLabel>
        <Textarea
          id="pb-when"
          className="min-h-16"
          maxLength={500}
          value={trigger}
          onChange={(e) => setTrigger(e.target.value)}
          placeholder="The customer asks about wholesale or ordering more than 10 pieces."
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="pb-do">Do</FieldLabel>
        <Textarea
          id="pb-do"
          className="min-h-28"
          maxLength={1500}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Ask quantity and deadline, add the label wholesale, assign to Ram, and tell them prices come today."
        />
        <FieldDescription>
          The AI can label the chat, assign it to a teammate by name, leave a team note or @mention someone, plan a
          follow-up, send a payment link, or hand over to a person.
        </FieldDescription>
      </Field>
      {save.error && <p className="text-[13px] text-destructive">{save.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          {existing ? 'Save' : 'Add playbook'}
        </Button>
      </DialogFooter>
    </form>
  )
}
