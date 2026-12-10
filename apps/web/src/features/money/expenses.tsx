import { type ExpenseItem, expenseBody, type SupplierBill } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { useAbility } from '@/hooks/use-ability'
import { addExpense, deleteExpense } from '@/lib/api'

// The server's rules; the amount is typed as text.
const expenseForm = z.object({
  spentOn: expenseBody.shape.spentOn,
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter what it cost'),
  category: expenseBody.shape.category,
  note: z.string().max(300),
})

/** A payment to a supplier for one order to them: what the form starts with. */
export type SupplierPayment = { purchaseOrderId: string; supplier: string; amount: number | null }

/**
 * What the shop spent outside its orders (Lifetimely's expenses), with a way to add one, and what it still owes
 * suppliers for goods that arrived (Prediko's payment terms), each paid as an expense linked to its order.
 */
export function Expenses({
  expenses,
  aiUsd,
  owed,
  money,
}: {
  expenses: ExpenseItem[]
  /** What the AI cost in the period, read from its usage; limits are set in Settings›Models, keys & usage. */
  aiUsd: number
  owed: SupplierBill[]
  money: (n: number, c?: string) => string
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [paying, setPaying] = useState<SupplierPayment>()
  const remove = useMutation({
    mutationFn: deleteExpense,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['money'] }),
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex flex-col gap-2">
      {canEdit && (
        <Button size="sm" variant="outline" className="self-start" onClick={() => setAdding(true)}>
          <Plus data-icon="inline-start" />
          Add expense
        </Button>
      )}
      {owed.length > 0 && (
        <section aria-label="Owed to suppliers" className="flex flex-col gap-1.5">
          <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Owed to suppliers</h3>
          <ul className="divide-y overflow-hidden rounded-[10px] border">
            {owed.map((b) => (
              <li key={b.orderId} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-foreground">{b.supplier}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    Received {formatDistanceToNowStrict(new Date(b.receivedAt), { addSuffix: true })}
                    {b.paymentTerms && ` · ${b.paymentTerms}`}
                  </span>
                </span>
                <span className="font-medium tabular-nums">{money(b.cost - b.paid)}</span>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setPaying({ purchaseOrderId: b.orderId, supplier: b.supplier, amount: b.cost - b.paid })
                    }
                  >
                    Record payment
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {aiUsd > 0 && (
        <Link
          to="/settings/ai-usage"
          className="flex items-center gap-3 rounded-[10px] border px-4 py-2.5 hover:bg-accent/40"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground">AI</span>
            <span className="truncate text-xs text-muted-foreground">Replies, jobs and routines</span>
          </span>
          <span className="font-medium tabular-nums">−{money(aiUsd, 'USD')}</span>
        </Link>
      )}
      {expenses.length === 0 ? (
        <p className="rounded-[10px] border px-4 py-5 text-muted-foreground">No other expenses in this period.</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-[10px] border">
          {expenses.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
                {format(new Date(e.spentOn), 'd MMM')}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-foreground">{e.category}</span>
                {e.note && <span className="truncate text-xs text-muted-foreground">{e.note}</span>}
              </span>
              <span className="font-medium tabular-nums">−{money(e.amount, e.currency)}</span>
              {canEdit && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${e.category}`}
                  className="size-7"
                  onClick={() => remove.mutate(e.id)}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md">
          {adding && <ExpenseForm onDone={() => setAdding(false)} />}
        </DialogContent>
      </Dialog>
      <PaySupplierDialog payment={paying} onClose={() => setPaying(undefined)} />
    </div>
  )
}

/** Records a payment to a supplier for one order, as an expense linked to it. */
export function PaySupplierDialog({ payment, onClose }: { payment?: SupplierPayment; onClose: () => void }) {
  return (
    <Dialog open={Boolean(payment)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {payment && <ExpenseForm payment={payment} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function ExpenseForm({ onDone, payment }: { onDone: () => void; payment?: SupplierPayment }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: addExpense,
    onSuccess: () => {
      toast.success(payment ? 'Payment recorded' : 'Expense added')
      void queryClient.invalidateQueries({ queryKey: ['money'] })
      if (payment) void queryClient.invalidateQueries({ queryKey: ['purchase-orders'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      spentOn: format(new Date(), 'yyyy-MM-dd'),
      amount: payment?.amount ? String(Math.round(payment.amount * 100) / 100) : '',
      category: payment ? 'Stock' : '',
      note: payment?.supplier ?? '',
    },
    validators: { onChange: expenseForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        spentOn: value.spentOn,
        amount: Number(value.amount),
        category: value.category.trim(),
        note: value.note.trim() || null,
        purchaseOrderId: payment?.purchaseOrderId ?? null,
      }),
  })
  const label = payment ? 'Record payment' : 'Add expense'
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{payment ? `Pay ${payment.supplier}` : label}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="category">
            {(f) => <f.TextField label="What for" maxLength={60} placeholder="Packaging, Facebook ads, rent" />}
          </form.AppField>
          <form.AppField name="amount">
            {(f) => <f.TextField label="Amount" inputMode="decimal" placeholder="2500" />}
          </form.AppField>
          <form.AppField name="spentOn">{(f) => <f.TextField label="Date" type="date" />}</form.AppField>
          <form.AppField name="note">{(f) => <f.TextField label="Note" maxLength={300} />}</form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{label}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
