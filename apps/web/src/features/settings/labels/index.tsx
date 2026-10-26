import type { LabelItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Pencil, Plus, Sparkles, Tag, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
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
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { createLabel, deleteLabel, labelsQuery, updateLabel } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

const SWATCHES = [
  '#3B82F6',
  '#0891B2',
  '#16A34A',
  '#65A30D',
  '#D97706',
  '#EA580C',
  '#DC2626',
  '#DB2777',
  '#7C3AED',
  '#8B8B8B',
]

export function SettingsLabels() {
  const { data: labels = [], isPending } = useQuery(labelsQuery)
  const ability = useAbility()
  const canManage = ability.can('update', 'Label')
  const [editing, setEditing] = useState<LabelItem | 'new' | null>(null)

  return (
    <ContentSection
      title="Labels"
      desc="Tag conversations to sort and filter them. The AI adds labels too, and new ones it creates appear here."
      action={
        canManage && (
          <Button onClick={() => setEditing('new')} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New label
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40 w-full" />}
      {!isPending && labels.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Tag />
            </EmptyMedia>
            <EmptyTitle>No labels yet</EmptyTitle>
            <EmptyDescription>Create labels like “lead”, “order” or “complaint”.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {labels.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {labels.map((label) => (
            <LabelRow key={label.id} label={label} canManage={canManage} onEdit={() => setEditing(label)} />
          ))}
        </ul>
      )}
      <LabelDialog
        label={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </ContentSection>
  )
}

function LabelRow({ label, canManage, onEdit }: { label: LabelItem; canManage: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteLabel(label.id),
    onSuccess: () => {
      toast.success(`Deleted ${label.name}`)
      void queryClient.invalidateQueries({ queryKey: ['labels'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
    },
  })

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: label.color }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-foreground">{label.name}</span>
          {label.createdBy === 'ai' && (
            <span className="inline-flex h-4.5 shrink-0 items-center gap-1 rounded-[5px] bg-ai-soft px-1.5 text-[11px] font-medium text-ai">
              <Sparkles className="size-2.5" />
              Created by the AI
            </span>
          )}
        </span>
        <span className={cn('truncate text-xs', label.description ? 'text-muted-foreground' : 'text-faint-foreground')}>
          {label.description || 'No description'}
        </span>
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {label.count} {label.count === 1 ? 'chat' : 'chats'}
      </span>
      {canManage && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Actions for ${label.name}`}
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
              <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete “{label.name}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  {label.count > 0
                    ? `It is removed from ${label.count} ${label.count === 1 ? 'conversation' : 'conversations'}.`
                    : 'No conversations use it.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => remove.mutate()}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </li>
  )
}

function LabelDialog({
  label,
  open,
  onOpenChange,
}: {
  label: LabelItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <LabelForm key={label?.id ?? 'new'} label={label} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function LabelForm({ label, onDone }: { label: LabelItem | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(label?.name ?? '')
  const [color, setColor] = useState(label?.color ?? SWATCHES[0] ?? '#3B82F6')
  const [description, setDescription] = useState(label?.description ?? '')

  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), color, description: description.trim() || null }
      return label ? updateLabel(label.id, body) : createLabel(body)
    },
    onSuccess: () => {
      toast.success(label ? 'Label saved' : `Created ${name.trim()}`)
      void queryClient.invalidateQueries({ queryKey: ['labels'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
      onDone()
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>{label ? 'Edit label' : 'New label'}</DialogTitle>
        <DialogDescription>
          {label && label.count > 0
            ? `Renaming updates ${label.count} ${label.count === 1 ? 'conversation' : 'conversations'}.`
            : 'Short and lowercase works best, e.g. “vip” or “wholesale”.'}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="label-name">Name</FieldLabel>
          <Input id="label-name" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel>Colour</FieldLabel>
          <fieldset className="flex flex-wrap gap-2" aria-label="Colour">
            {SWATCHES.map((swatch) => (
              <label
                key={swatch}
                title={swatch}
                className={cn(
                  'size-6 cursor-pointer rounded-full ring-offset-2 ring-offset-background transition-shadow has-focus-visible:ring-2 has-focus-visible:ring-ring',
                  color === swatch && 'ring-2 ring-foreground/60',
                )}
                style={{ backgroundColor: swatch }}
              >
                <input
                  type="radio"
                  name="label-colour"
                  value={swatch}
                  checked={color === swatch}
                  onChange={() => setColor(swatch)}
                  className="sr-only"
                  aria-label={swatch}
                />
              </label>
            ))}
          </fieldset>
        </Field>
        <Field>
          <FieldLabel htmlFor="label-description">Description</FieldLabel>
          <Input
            id="label-description"
            maxLength={200}
            placeholder="Optional, e.g. Buys in bulk for a shop"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </FieldGroup>
      {save.error && <p className="text-[13px] text-destructive">{save.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || !name.trim()}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          {label ? 'Save' : 'Create label'}
        </Button>
      </DialogFooter>
    </form>
  )
}
