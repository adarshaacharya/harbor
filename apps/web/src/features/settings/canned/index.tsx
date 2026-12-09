import { type CannedResponseBody, type CannedResponseItem, cannedResponseBody } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Pencil, Plus, Trash2, Zap } from 'lucide-react'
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { cannedResponsesQuery, createCannedResponse, deleteCannedResponse, updateCannedResponse } from '@/lib/api'
import { ContentSection } from '../components/content-section'

export function SettingsCanned() {
  const { data: items = [], isPending } = useQuery(cannedResponsesQuery)
  const ability = useAbility()
  const [editing, setEditing] = useState<CannedResponseItem | 'new' | null>(null)

  return (
    <ContentSection
      title="Saved replies"
      desc="Answers you send often. In any chat, type / and the shortcut to insert one."
      action={
        ability.can('create', 'CannedResponse') && (
          <Button onClick={() => setEditing('new')} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New reply
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40 w-full" />}
      {!isPending && items.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Zap />
            </EmptyMedia>
            <EmptyTitle>No saved replies yet</EmptyTitle>
            <EmptyDescription>
              Save answers like delivery times, payment options or your return policy.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {items.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {items.map((item) => (
            <CannedRow key={item.id} item={item} onEdit={() => setEditing(item)} />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          {editing !== null && (
            <CannedForm
              key={editing === 'new' ? 'new' : editing.id}
              item={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function CannedRow({ item, onEdit }: { item: CannedResponseItem; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const subject = { __type: 'CannedResponse' as const, createdByUserId: item.createdBy?.id ?? null }
  const canEdit = ability.can('update', subject)
  const canDelete = ability.can('delete', subject)
  const remove = useMutation({
    mutationFn: () => deleteCannedResponse(item.id),
    onSuccess: () => {
      toast.success(`Deleted /${item.shortcut}`)
      void queryClient.invalidateQueries({ queryKey: ['canned-responses'] })
    },
  })

  return (
    <li className="relative grid gap-1.5 px-4 py-3.5 md:grid-cols-[150px_minmax(0,1fr)_28px] md:gap-4">
      <code className="self-start justify-self-start rounded-md bg-muted px-1.75 py-0.5 font-mono text-xs text-foreground">
        /{item.shortcut}
      </code>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="line-clamp-3 text-pretty whitespace-pre-wrap text-foreground">
          {item.content.split(/(\{\{\w+\}\})/).map((part, i) =>
            /^\{\{/.test(part) ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
              <code key={i} className="rounded bg-muted px-1 font-mono text-[11px] text-foreground">
                {part}
              </code>
            ) : (
              part
            ),
          )}
        </p>
        {item.createdBy && <span className="text-xs text-muted-foreground">by {item.createdBy.name}</span>}
      </div>
      {(canEdit || canDelete) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Actions for /${item.shortcut}`}
              className="size-7 text-muted-foreground max-md:absolute max-md:end-2.5 max-md:top-2.5"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && (
              <DropdownMenuItem onClick={onEdit}>
                <Pencil />
                Edit
              </DropdownMenuItem>
            )}
            {canDelete && (
              <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
}

function CannedForm({ item, onDone }: { item: CannedResponseItem | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: CannedResponseBody) => (item ? updateCannedResponse(item.id, body) : createCannedResponse(body)),
    onSuccess: (_, body) => {
      toast.success(item ? 'Saved reply updated' : `Created /${body.shortcut}`)
      void queryClient.invalidateQueries({ queryKey: ['canned-responses'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: { shortcut: item?.shortcut ?? '', content: item?.content ?? '' },
    validators: { onChange: cannedResponseBody },
    onSubmit: ({ value }) => save.mutateAsync({ shortcut: value.shortcut.trim(), content: value.content.trim() }),
  })
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>{item ? 'Edit saved reply' : 'New saved reply'}</DialogTitle>
          <DialogDescription>Teammates insert it by typing / and the shortcut in the reply box.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <form.Field
            name="shortcut"
            listeners={{
              onChange: ({ value, fieldApi }) => {
                const shortcut = value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
                if (shortcut !== value) fieldApi.setValue(shortcut)
              },
            }}
          >
            {(field) => {
              const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
              return (
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="canned-shortcut">Shortcut</FieldLabel>
                  <div className="flex items-center rounded-md border focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
                    <span className="ps-3 text-[13px] text-muted-foreground">/</span>
                    <input
                      id="canned-shortcut"
                      maxLength={40}
                      placeholder="delivery"
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      className="h-9 flex-1 bg-transparent px-1 text-sm outline-none"
                    />
                  </div>
                  {invalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              )
            }}
          </form.Field>
          <form.AppField name="content">
            {(field) => (
              <field.TextareaField
                label="Reply"
                rows={5}
                maxLength={2000}
                placeholder="Hi {{first_name}}! We deliver inside the valley in 1–2 days."
                description={
                  <>
                    <code className="text-xs">{'{{name}}'}</code> and{' '}
                    <code className="text-xs">{'{{first_name}}'}</code> are replaced with the customer’s name.
                  </>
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
          <form.SubmitButton>{item ? 'Save' : 'Create'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
