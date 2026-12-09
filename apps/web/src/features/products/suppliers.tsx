import { type SupplierBody, type SupplierItem, supplierBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MoreHorizontal, Pencil, Plus, Trash2, Truck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { PageHeader } from '@/components/layout/page-header'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { createSupplier, deleteSupplier, suppliersQuery, updateProduct, updateSupplier } from '@/lib/api'
import { PurchaseOrders } from './purchase-orders'

// The server's rules; the form types numbers as text.
const supplierForm = z.object({
  name: supplierBody.shape.name,
  contact: z.string().max(120),
  leadDays: z.string().regex(/^\d{0,3}$/, 'Days, as a number'),
  paymentTerms: z.string().max(200),
  notes: z.string().max(1000),
})

/** Who the shop buys its products from (Prediko's suppliers): restocking and orders to them go by these. */
export function Suppliers() {
  const { data: suppliers = [], isPending } = useQuery(suppliersQuery)
  const canEdit = useAbility().can('update', 'Product')
  const [editing, setEditing] = useState<SupplierItem | 'new' | null>(null)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Suppliers"
        back={{ to: '/products', label: 'Products' }}
        actions={
          canEdit && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus data-icon="inline-start" />
              New supplier
            </Button>
          )
        }
      />
      <div className="flex max-w-3xl flex-col gap-4 p-4 text-[13px] md:p-6">
        <PurchaseOrders />
        {isPending && <Skeleton className="h-32 w-full" />}
        {!isPending && suppliers.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Truck />
              </EmptyMedia>
              <EmptyTitle>No suppliers yet</EmptyTitle>
              <EmptyDescription>Add who you buy from, then pick them on each product.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {suppliers.length > 0 && (
          <h2 className="-mb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Suppliers</h2>
        )}
        {suppliers.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-xl border">
            {suppliers.map((s) => (
              <SupplierRow key={s.id} supplier={s} canEdit={canEdit} onEdit={() => setEditing(s)} />
            ))}
          </ul>
        )}
      </div>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <SupplierForm
              key={editing === 'new' ? 'new' : editing.id}
              supplier={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SupplierRow({
  supplier: s,
  canEdit,
  onEdit,
}: {
  supplier: SupplierItem
  canEdit: boolean
  onEdit: () => void
}) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteSupplier(s.id),
    onSuccess: () => {
      toast.success(`Removed ${s.name}`)
      void queryClient.invalidateQueries({ queryKey: suppliersQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
  })
  const detail = [s.contact, s.leadDays !== null && `${s.leadDays} days to arrive`, s.paymentTerms]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{s.name}</span>
        {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {s.products} {s.products === 1 ? 'product' : 'products'}
      </span>
      {canEdit && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${s.name}`} className="size-7">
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
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {s.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {s.products
                    ? `${s.products} ${s.products === 1 ? 'product is' : 'products are'} left without a supplier.`
                    : 'No products use them.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => remove.mutate()}
                >
                  Remove
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </li>
  )
}

function SupplierForm({ supplier, onDone }: { supplier: SupplierItem | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: SupplierBody) => (supplier ? updateSupplier(supplier.id, body) : createSupplier(body)),
    onSuccess: (_, body) => {
      toast.success(supplier ? 'Supplier saved' : `Added ${body.name}`)
      void queryClient.invalidateQueries({ queryKey: suppliersQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: supplier?.name ?? '',
      contact: supplier?.contact ?? '',
      leadDays: supplier?.leadDays?.toString() ?? '',
      paymentTerms: supplier?.paymentTerms ?? '',
      notes: supplier?.notes ?? '',
    },
    validators: { onChange: supplierForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        contact: value.contact.trim() || null,
        leadDays: value.leadDays ? Number(value.leadDays) : null,
        paymentTerms: value.paymentTerms.trim() || null,
        notes: value.notes.trim() || null,
      }),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{supplier ? 'Edit supplier' : 'New supplier'}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="name">
            {(f) => <f.TextField label="Name" maxLength={80} placeholder="Kathmandu Textiles" />}
          </form.AppField>
          <form.AppField name="contact">
            {(f) => <f.TextField label="Contact" maxLength={120} placeholder="WhatsApp, phone or email" />}
          </form.AppField>
          <form.AppField name="leadDays">
            {(f) => <f.TextField label="Days to arrive" inputMode="numeric" placeholder="7" />}
          </form.AppField>
          <form.AppField name="paymentTerms">
            {(f) => (
              <f.TextField label="How you pay them" maxLength={200} placeholder="50% upfront, rest on delivery" />
            )}
          </form.AppField>
          <form.AppField name="notes">
            {(f) => <f.TextareaField label="Notes" rows={2} maxLength={1000} />}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{supplier ? 'Save' : 'Add supplier'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

const NONE = '__none'

/** Who the shop buys a product from, picked on its page; only people who can change products see it. */
export function ProductSupplier({ productId, supplierId }: { productId: string; supplierId: string | null }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const { data: suppliers = [] } = useQuery({ ...suppliersQuery, enabled: canEdit })
  const save = useMutation({
    mutationFn: (next: string | null) => updateProduct(productId, { supplierId: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: suppliersQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!canEdit) return null
  return (
    <section className="flex items-center gap-3">
      <span className="font-medium text-foreground">Supplier</span>
      <Select value={supplierId ?? NONE} onValueChange={(v) => save.mutate(v === NONE ? null : v)}>
        <SelectTrigger aria-label="Supplier" size="sm" className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>None</SelectItem>
          {suppliers.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Link to="/products/suppliers" className="text-xs text-muted-foreground hover:text-foreground hover:underline">
        Manage
      </Link>
    </section>
  )
}
