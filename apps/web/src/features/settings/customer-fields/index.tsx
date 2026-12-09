import { type CustomerFieldBody, type CustomerFieldItem, customerFieldBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, MoreHorizontal, Pencil, Plus, TextCursorInput, Trash2 } from 'lucide-react'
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
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { createCustomerField, customerFieldsQuery, deleteCustomerField, updateCustomerField } from '@/lib/api'
import { ContentSection } from '../components/content-section'

const splitChoices = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  ),
]

// The server's rules; choices are typed as one line, split on commas.
const fieldForm = z.object({
  name: customerFieldBody.shape.name,
  description: z.string().max(300),
  choices: z.string().refine((v) => splitChoices(v).length <= 30, 'Up to 30 choices'),
  private: z.boolean(),
})

/** The shop's own customer details ("Skin type", "Wedding date") that the AI fills in from the chat. */
export function SettingsCustomerFields() {
  const { data: fields = [], isPending } = useQuery(customerFieldsQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<CustomerFieldItem | 'new' | null>(null)

  return (
    <ContentSection
      title="Customer fields"
      desc="Details you want to know about each customer. The AI fills them in from the chat, except private ones."
      action={
        canManage && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus data-icon="inline-start" />
            New field
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-32 w-full" />}
      {!isPending && fields.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TextCursorInput />
            </EmptyMedia>
            <EmptyTitle>No fields yet</EmptyTitle>
            <EmptyDescription>Add one like “Skin type” or “Wedding date”.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {fields.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {fields.map((field) => (
            <FieldRow key={field.id} field={field} canManage={canManage} onEdit={() => setEditing(field)} />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <FieldForm
              key={editing === 'new' ? 'new' : editing.id}
              field={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function FieldRow({ field, canManage, onEdit }: { field: CustomerFieldItem; canManage: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteCustomerField(field.id),
    onSuccess: () => {
      toast.success(`Deleted ${field.name}`)
      void queryClient.invalidateQueries({ queryKey: ['customer-fields'] })
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
    },
  })
  const detail = [field.description, field.options.length > 0 && field.options.join(', ')].filter(Boolean).join(' · ')

  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1.5 truncate font-medium">
          {field.name}
          {field.private && <Lock aria-label="Private" className="size-3 shrink-0 text-muted-foreground" />}
        </span>
        {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {field.count} {field.count === 1 ? 'customer' : 'customers'}
      </span>
      {canManage && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${field.name}`} className="size-7">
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
                <AlertDialogTitle>Delete “{field.name}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  {field.count > 0
                    ? `It is cleared from ${field.count} ${field.count === 1 ? 'customer' : 'customers'}.`
                    : 'No customers have it yet.'}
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

function FieldForm({ field, onDone }: { field: CustomerFieldItem | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: CustomerFieldBody) => (field ? updateCustomerField(field.id, body) : createCustomerField(body)),
    onSuccess: (_, body) => {
      toast.success(field ? 'Field saved' : `Added ${body.name}`)
      void queryClient.invalidateQueries({ queryKey: ['customer-fields'] })
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: field?.name ?? '',
      description: field?.description ?? '',
      choices: field?.options.join(', ') ?? '',
      private: field?.private ?? false,
    },
    validators: { onChange: fieldForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        description: value.description.trim() || null,
        options: splitChoices(value.choices),
        private: value.private,
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{field ? 'Edit field' : 'New field'}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">
            {(f) => <f.TextField label="Name" maxLength={60} placeholder="Skin type" />}
          </form.AppField>
          {/* Only the AI reads this, and it never sees a private field. */}
          <form.Subscribe selector={(s) => s.values.private}>
            {(isPrivate) =>
              !isPrivate && (
                <form.AppField name="description">
                  {(f) => (
                    <f.TextField label="What to look for" maxLength={300} placeholder="What skin they say they have" />
                  )}
                </form.AppField>
              )
            }
          </form.Subscribe>
          <form.AppField name="choices">
            {(f) => (
              <f.TextField
                label="Choices"
                placeholder="dry, oily, normal"
                description="Optional. Separate with commas."
              />
            )}
          </form.AppField>
          <form.AppField name="private">
            {(f) => <f.SwitchField label="Private" description="Only your team sees it. The AI never does." />}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{field ? 'Save' : 'Add field'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
