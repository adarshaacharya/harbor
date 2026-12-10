import { type ExpenseItem, expenseBody, type MoneyOut, type SupplierBill } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { ChevronRight, Trash2 } from 'lucide-react'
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

/** One line of what the period cost: an expense the team added, fees a payer kept, or a refund. */
type Cost = { key: string; at: string; amount: number; currency: string } & (
  | { kind: 'expense'; expense: ExpenseItem }
  | { kind: 'out'; out: MoneyOut }
)

const row = 'flex items-center gap-3 px-3.5 py-2.5 md:px-4.5'

/**
 * What the period cost, newest first: expenses the team added (Lifetimely's), fees couriers and wallets kept, refunds
 * the owner approved, and the AI. Above them, what the shop still owes suppliers for goods that arrived (Prediko's
 * payment terms), each paid as an expense linked to its order.
 */
export function Costs({
  expenses,
  out,
  aiUsd,
  owed,
  money,
  adding,
  onAdding,
}: {
  expenses: ExpenseItem[]
  out: MoneyOut[]
  /** What the AI cost in the period, read from its usage; limits are set in Settings›Models, keys & usage. */
  aiUsd: number
  owed: SupplierBill[]
  money: (n: number, c?: string) => string
  /** The Add expense dialog, opened from the page's tab bar. */
  adding: boolean
  onAdding: (open: boolean) => void
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const queryClient = useQueryClient()
  const [paying, setPaying] = useState<SupplierPayment>()
  const remove = useMutation({
    mutationFn: deleteExpense,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['money'] }),
    onError: (err) => toast.error(err.message),
  })
  const costs: Cost[] = [
    ...expenses.map((e) => ({
      kind: 'expense' as const,
      key: `e-${e.id}`,
      at: `${e.spentOn}T00:00`,
      amount: e.amount,
      currency: e.currency,
      expense: e,
    })),
    ...out.map((o) => ({
      kind: 'out' as const,
      key: `${o.kind}-${o.at}-${o.orderNumber ?? o.source}`,
      at: o.at,
      amount: o.amount,
      currency: o.currency,
      out: o,
    })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

  return (
    <div className="flex flex-col gap-6">
      {owed.length > 0 && (
        <section aria-label="Owed to suppliers" className="flex flex-col gap-2">
          <h2 className="font-medium text-foreground">
            Owed to suppliers{' '}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{owed.length}</span>
          </h2>
          <ul className="divide-y overflow-hidden rounded-[10px] border">
            {owed.map((b) => (
              <li key={b.orderId} className={row}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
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
      {costs.length === 0 && aiUsd <= 0 ? (
        <p className="py-6 text-muted-foreground">No costs this period.</p>
      ) : (
        <ul aria-label="Costs" className="divide-y overflow-hidden rounded-[10px] border">
          {aiUsd > 0 && (
            <li>
              <Link to="/settings/ai-usage" className={`${row} transition-colors hover:bg-accent/60`}>
                <span className="w-14 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-medium text-foreground">AI</span>
                  <span className="truncate text-xs text-muted-foreground">Replies, jobs and routines</span>
                </span>
                <span className="font-medium tabular-nums">−{money(aiUsd, 'USD')}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          )}
          {costs.map((c) => (
            <li key={c.key}>
              {c.kind === 'expense' ? (
                <div className={row}>
                  <Day at={c.at} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium text-foreground">{c.expense.category}</span>
                    {c.expense.note && <span className="truncate text-xs text-muted-foreground">{c.expense.note}</span>}
                  </span>
                  <span className="font-medium tabular-nums">−{money(c.amount, c.currency)}</span>
                  {canEdit && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${c.expense.category}`}
                      className="size-7"
                      onClick={() => remove.mutate(c.expense.id)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ) : (
                <OutRow out={c.out} money={money} />
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={adding} onOpenChange={onAdding}>
        <DialogContent className="sm:max-w-md">
          {adding && <ExpenseForm onDone={() => onAdding(false)} />}
        </DialogContent>
      </Dialog>
      <PaySupplierDialog payment={paying} onClose={() => setPaying(undefined)} />
    </div>
  )
}

function Day({ at }: { at: string }) {
  return (
    <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">{format(new Date(at), 'd MMM')}</span>
  )
}

/** Money that went out: fees a payer kept, or a refund the owner approved (opens its order). */
function OutRow({ out: o, money }: { out: MoneyOut; money: (n: number, c?: string) => string }) {
  const body = (
    <>
      <Day at={o.at} />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {o.kind === 'fee' ? `Fees kept by ${o.source}` : `Refund for order #${o.orderNumber}`}
      </span>
      <span className="font-medium tabular-nums">−{money(o.amount, o.currency)}</span>
    </>
  )
  if (o.kind === 'refund' && o.orderNumber) {
    return (
      <Link
        to="/orders"
        search={{ status: 'all', order: o.orderNumber }}
        className={`${row} transition-colors hover:bg-accent/60`}
      >
        {body}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    )
  }
  return <div className={row}>{body}</div>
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
