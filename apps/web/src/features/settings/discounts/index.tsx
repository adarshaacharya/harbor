import { type DiscountCode, discountCodeBody, formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Pencil, Plus, TicketPercent, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { deleteDiscountCode, discountCodesQuery, saveDiscountCode, workspaceQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'

const rules = discountCodeBody.shape
// The server's rules, with the fields a person types: blank means no limit or no end.
const codeForm = z
  .object({
    code: rules.code,
    kind: rules.kind,
    value: z.number({ error: 'Enter an amount' }).positive('More than 0').max(1_000_000),
    minOrder: z.number().min(0).max(1_000_000).or(z.literal('')),
    maxUses: z.number().int().min(1).max(1_000_000).or(z.literal('')),
    perCustomer: z.number({ error: 'Enter a number' }).int().min(1).max(1000),
    endsOn: z.string(),
    note: rules.note,
    enabled: z.boolean(),
  })
  .refine((v) => v.kind !== 'percent' || v.value <= 100, { message: '100% at most', path: ['value'] })

const isEnded = (c: DiscountCode) => c.endsAt !== null && new Date(c.endsAt) < new Date()

/** The shop's own discount codes: the owner makes them, the AI checks and applies the one a customer names. */
export function SettingsDiscounts() {
  const { data: codes = [], isPending } = useQuery(discountCodesQuery)
  const { data: shop } = useQuery(workspaceQuery)
  const currency = shop?.currency ?? 'USD'
  const canManage = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<DiscountCode | 'new' | null>(null)

  return (
    <ContentSection
      title="Discount codes"
      desc="Codes customers can use when they order in chat. The AI checks each one before it applies it."
      action={
        canManage && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus data-icon="inline-start" />
            New code
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-32 w-full" />}
      {!isPending && codes.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TicketPercent />
            </EmptyMedia>
            <EmptyTitle>No codes yet</EmptyTitle>
            <EmptyDescription>Add one like “DASHAIN10” for 10% off.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {codes.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {codes.map((code) => (
            <CodeRow
              key={code.id}
              code={code}
              currency={currency}
              canManage={canManage}
              onEdit={() => setEditing(code)}
            />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <CodeForm
              key={editing === 'new' ? 'new' : editing.id}
              code={editing === 'new' ? null : editing}
              currency={currency}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function offText(c: Pick<DiscountCode, 'kind' | 'value'>, currency: string) {
  return c.kind === 'percent' ? `${c.value}% off` : `${formatMoney(c.value, currency)} off`
}

function CodeRow({
  code,
  currency,
  canManage,
  onEdit,
}: {
  code: DiscountCode
  currency: string
  canManage: boolean
  onEdit: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => deleteDiscountCode(code.id),
    onSuccess: () => {
      toast.success(`Deleted ${code.code}`)
      void queryClient.invalidateQueries({ queryKey: ['discounts'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const detail = [
    offText(code, currency),
    code.minOrder > 0 && `over ${formatMoney(code.minOrder, currency)}`,
    code.contact && `only ${code.contact.name ?? 'one customer'}`,
    code.endsAt && `until ${new Date(code.endsAt).toLocaleDateString()}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const state = !code.enabled
    ? 'Off'
    : isEnded(code)
      ? 'Ended'
      : code.maxUses && code.used >= code.maxUses
        ? 'Used up'
        : null

  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2 truncate font-medium font-mono">
          {code.code}
          {state && (
            <Badge variant="outline" className="font-sans">
              {state}
            </Badge>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {code.used}
        {code.maxUses ? ` of ${code.maxUses}` : ''} used
      </span>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${code.code}`} className="size-7">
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
    </li>
  )
}

function CodeForm({ code, currency, onDone }: { code: DiscountCode | null; currency: string; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: Parameters<typeof saveDiscountCode>[0]) => saveDiscountCode(body, code?.id),
    onSuccess: (saved) => {
      toast.success(code ? 'Code saved' : `Added ${saved.code}`)
      void queryClient.invalidateQueries({ queryKey: ['discounts'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      code: code?.code ?? '',
      kind: code?.kind ?? 'percent',
      value: code?.value ?? ('' as number | ''),
      minOrder: code?.minOrder || ('' as number | ''),
      maxUses: code?.maxUses ?? ('' as number | ''),
      perCustomer: code?.perCustomer ?? 1,
      endsOn: code?.endsAt ? code.endsAt.slice(0, 10) : '',
      note: code?.note ?? '',
      enabled: code?.enabled ?? true,
    },
    validators: { onChange: codeForm },
    onSubmit: ({ value: v }) =>
      save.mutateAsync({
        code: v.code.trim().toUpperCase(),
        kind: v.kind,
        value: Number(v.value),
        minOrder: v.minOrder === '' ? 0 : v.minOrder,
        maxUses: v.maxUses === '' ? null : v.maxUses,
        perCustomer: v.perCustomer,
        contactId: code?.contact?.id ?? null,
        // The end of that day, so a code "until the 15th" still works on the 15th.
        endsAt: v.endsOn ? new Date(`${v.endsOn}T23:59:59`).toISOString() : null,
        enabled: v.enabled,
        note: v.note.trim(),
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{code ? `Edit ${code.code}` : 'New code'}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="code">
            {(f) => <f.TextField label="Code" maxLength={40} placeholder="DASHAIN10" className="uppercase" />}
          </form.AppField>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="kind">
              {(f) => (
                <f.SelectField
                  label="Takes off"
                  options={[
                    { value: 'percent', label: 'A percent' },
                    { value: 'amount', label: `An amount (${currency})` },
                  ]}
                />
              )}
            </form.AppField>
            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) => (
                <form.AppField name="value">
                  {(f) => (
                    <f.TextField
                      label={kind === 'percent' ? 'Percent' : 'Amount'}
                      type="number"
                      min={0}
                      placeholder={kind === 'percent' ? '10' : '200'}
                    />
                  )}
                </form.AppField>
              )}
            </form.Subscribe>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="minOrder">
              {(f) => <f.TextField label="Items over" type="number" min={0} placeholder="Any total" />}
            </form.AppField>
            <form.AppField name="endsOn">{(f) => <f.TextField label="Until" type="date" />}</form.AppField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="maxUses">
              {(f) => <f.TextField label="Uses in all" type="number" min={1} placeholder="No limit" />}
            </form.AppField>
            <form.AppField name="perCustomer">
              {(f) => <f.TextField label="Uses per customer" type="number" min={1} />}
            </form.AppField>
          </div>
          <form.AppField name="note">
            {(f) => (
              <f.TextField
                label="What it’s for"
                maxLength={300}
                placeholder="Dashain sale, posted on Instagram"
                description="Optional. The AI reads it."
              />
            )}
          </form.AppField>
          <form.AppField name="enabled">{(f) => <f.SwitchField label="On" />}</form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{code ? 'Save' : 'Add code'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
