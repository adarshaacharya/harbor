import { type LabelBody, type LabelItem, labelBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Pencil, Plus, Sparkles, Tag, Trash2, Zap } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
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
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, createLabel, deleteLabel, labelsQuery, updateLabel } from '@/lib/api'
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

// The server's rules; an empty description is sent as null.
const labelForm = z
  .object({
    name: labelBody.shape.name,
    color: labelBody.shape.color,
    description: labelBody.shape.description.unwrap().unwrap(),
    autoApply: z.boolean(),
  })
  // The description is what the AI goes by when it adds the label.
  .refine((v) => !v.autoApply || v.description.trim(), {
    message: 'Say when it applies, so the AI knows when to add it',
    path: ['description'],
  })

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
          {label.autoApply && (
            <span className="inline-flex h-4.5 shrink-0 items-center gap-1 rounded-[5px] bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">
              <Zap className="size-2.5" />
              Auto
            </span>
          )}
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
  const save = useMutation({
    mutationFn: (body: LabelBody) => (label ? updateLabel(label.id, body) : createLabel(body)),
    onSuccess: (_, body) => {
      toast.success(label ? 'Label saved' : `Created ${body.name}`)
      void queryClient.invalidateQueries({ queryKey: ['labels'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: label?.name ?? '',
      color: label?.color ?? SWATCHES[0] ?? '#3B82F6',
      description: label?.description ?? '',
      autoApply: label?.autoApply ?? false,
    },
    validators: { onChange: labelForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        color: value.color,
        description: value.description.trim() || null,
        autoApply: value.autoApply,
      }),
  })
  const { data: ai } = useQuery(aiSettingsQuery)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>{label ? 'Edit label' : 'New label'}</DialogTitle>
          <DialogDescription>
            {label && label.count > 0
              ? `Renaming updates ${label.count} ${label.count === 1 ? 'conversation' : 'conversations'}.`
              : 'Short and lowercase works best, e.g. “vip” or “wholesale”.'}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={40} />}</form.AppField>
          <form.Field name="color">
            {(field) => (
              <Field>
                <FieldLabel>Colour</FieldLabel>
                <fieldset className="flex flex-wrap gap-2" aria-label="Colour">
                  {SWATCHES.map((swatch) => (
                    <label
                      key={swatch}
                      title={swatch}
                      className={cn(
                        'size-6 cursor-pointer rounded-full ring-offset-2 ring-offset-background transition-shadow has-focus-visible:ring-2 has-focus-visible:ring-ring',
                        field.state.value === swatch && 'ring-2 ring-foreground/60',
                      )}
                      style={{ backgroundColor: swatch }}
                    >
                      <input
                        type="radio"
                        name="label-colour"
                        value={swatch}
                        checked={field.state.value === swatch}
                        onChange={() => field.handleChange(swatch)}
                        className="sr-only"
                        aria-label={swatch}
                      />
                    </label>
                  ))}
                </fieldset>
              </Field>
            )}
          </form.Field>
          <form.AppField name="description">
            {(field) => (
              <field.TextField
                label="Description"
                maxLength={200}
                placeholder="When it applies, e.g. Wants to buy in bulk to resell"
              />
            )}
          </form.AppField>
          <form.AppField name="autoApply">
            {(field) => (
              <field.SwitchField
                label="Add automatically"
                description={
                  ai?.checksKeyHint
                    ? 'The AI adds it to chats that fit the description.'
                    : 'Needs Decisions, in Settings → Models, keys & usage.'
                }
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>{label ? 'Save' : 'Create label'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
