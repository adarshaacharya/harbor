import { type Playbook, type PlaybookBody, playbookBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { MoreHorizontal, Pencil, Plus, Trash2, Workflow } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { deletePlaybook, playbooksQuery, savePlaybook } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { LearnedTag, useLearned } from '../components/learned-tag'

/** Starting points; the owner edits names to match their own team. */
const EXAMPLES: Omit<PlaybookBody, 'enabled'>[] = [
  {
    name: 'Bargaining',
    trigger: 'The customer asks for a lower price, a discount, or a better deal on an item.',
    instructions:
      'Thank them and stay friendly. Come down in small steps, about 5% at a time, and ask for the order with each step. Before cutting the price, offer 2 for a better price or a matching item. If they keep pushing after two steps, say it is your best price. Never go lower for rude customers.',
  },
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
  const learned = useLearned('playbookId')
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<Playbook | Omit<PlaybookBody, 'enabled'> | 'new' | null>(null)
  const unused = EXAMPLES.filter((e) => !items.some((p) => p.name.toLowerCase() === e.name.toLowerCase()))

  return (
    <ContentSection
      desc="How to handle a situation, step by step. The AI follows the one that fits the chat."
      action={
        canEdit && (
          <Button onClick={() => setEditing('new')} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New skill
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40" />}
      {items.length > 0 && (
        <SettingsBox>
          {items.map((p) => (
            <PlaybookRow
              key={p.id}
              playbook={p}
              canEdit={canEdit}
              onEdit={() => setEditing(p)}
              learned={learned.get(p.id)}
            />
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
        Skills apply where the AI is answering. Test them with “Try it” at the top of this page.
      </p>
      <PlaybookDialog value={editing} onClose={() => setEditing(null)} />
    </ContentSection>
  )
}

export function PlaybookRow({
  playbook,
  canEdit,
  onEdit,
  learned,
}: {
  playbook: Playbook
  canEdit: boolean
  onEdit: () => void
  /** Set when the AI learned it: the chat it came from, if any. */
  learned?: string | null
}) {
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
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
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
      {learned !== undefined && <LearnedTag chat={learned} />}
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

export function PlaybookDialog({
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

// The server's rules; enabled is kept as it is.
const playbookForm = playbookBody.pick({ name: true, trigger: true, instructions: true })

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
  const save = useMutation({
    mutationFn: (body: PlaybookBody) => savePlaybook(body, existing?.id),
    onSuccess: () => {
      toast.success(existing ? 'Skill saved' : 'Skill added. The AI uses it from the next message.')
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: { name: start.name, trigger: start.trigger, instructions: start.instructions },
    validators: { onChange: playbookForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        trigger: value.trigger.trim(),
        instructions: value.instructions.trim(),
        enabled: existing?.enabled ?? true,
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{existing ? 'Edit skill' : 'New skill'}</DialogTitle>
          <DialogDescription>Write it like you would brief a new shop assistant.</DialogDescription>
        </DialogHeader>
        <form.AppField name="name">
          {(field) => <field.TextField label="Name" maxLength={80} placeholder="e.g. Wholesale enquiry" />}
        </form.AppField>
        <form.AppField name="trigger">
          {(field) => (
            <field.TextareaField
              label="When"
              className="[&_textarea]:min-h-16"
              maxLength={500}
              placeholder="The customer asks about wholesale or ordering more than 10 pieces."
            />
          )}
        </form.AppField>
        <form.AppField name="instructions">
          {(field) => (
            <field.MarkdownField
              label="Do"
              minRows={4}
              placeholder="Ask quantity and deadline, add the label wholesale, assign to Ram, and tell them prices come today."
              description="The AI can label the chat, assign it to a teammate by name, leave a team note or @mention someone, plan a follow-up, send a payment link, or hand over to a person."
            />
          )}
        </form.AppField>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>{existing ? 'Save' : 'Add skill'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
