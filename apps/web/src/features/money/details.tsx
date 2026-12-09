import { formatMoney } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { payoutQuery, toCollectQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/** The orders behind one "to collect" line, oldest first, each opening its order. */
export function ToCollectSheet({
  source,
  money,
  onClose,
}: {
  source?: string
  money: (n: number, currency?: string) => string
  onClose: () => void
}) {
  const { data } = useQuery({ ...toCollectQuery(source ?? ''), enabled: Boolean(source) })
  return (
    <Sheet open={Boolean(source)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle>{source}</SheetTitle>
          <SheetDescription>
            {data
              ? `${data.length} ${data.length === 1 ? 'order' : 'orders'}, ${data.some((o) => o.payBy) ? 'earliest due first' : 'oldest first'}`
              : ' '}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto text-[13px]">
          {!data ? (
            <Skeleton className="m-4 h-32" />
          ) : (
            <ul className="divide-y">
              {data.map((o) => (
                <li key={o.number}>
                  <Link
                    to="/orders"
                    search={{ status: 'all', order: o.number }}
                    className="flex items-center gap-3 px-4 py-2.5 hover:bg-accent/60"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-medium text-foreground">
                        #{o.number} {o.customer && <span className="font-normal">· {o.customer}</span>}
                      </span>
                      <span
                        className={cn(
                          'text-xs text-muted-foreground',
                          (o.payBy ? o.overdue : o.days > 7) && 'text-warning-foreground',
                        )}
                      >
                        {o.payBy
                          ? `${o.overdue ? 'Was due' : 'Due'} ${format(new Date(`${o.payBy}T00:00`), 'd MMM')}`
                          : `${format(new Date(o.since), 'd MMM')} · ${o.days} ${o.days === 1 ? 'day' : 'days'}`}
                        {o.tracking && ` · ${o.tracking}`}
                      </span>
                    </span>
                    <span className="font-medium tabular-nums">{money(o.due, o.currency)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

const STATUS = {
  paid: 'Paid',
  'amount differs': 'Amount differs',
  'already paid': 'Already paid',
  'no match': 'No order',
} as Record<string, string>

/** A payout as its statement: collected, fees and what reached the shop, then every line and its order. */
export function PayoutSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const { data } = useQuery({ ...payoutQuery(id ?? ''), enabled: Boolean(id) })
  const money = (n: number) => (data ? formatMoney(n, data.currency) : '')
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle>{data ? `${data.source} payout` : 'Payout'}</SheetTitle>
          <SheetDescription>
            {data ? [format(new Date(data.at), 'd MMM yyyy'), data.reference].filter(Boolean).join(' · ') : ' '}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto text-[13px]">
          {!data ? (
            <Skeleton className="m-4 h-32" />
          ) : (
            <>
              <dl className="grid grid-cols-3 border-b">
                {[
                  ['Collected', money(data.paid + data.fees)],
                  ['Fees', `−${money(data.fees)}`],
                  ['To you', money(data.paid)],
                ].map(([label, value], i) => (
                  <div key={label} className={cn('flex flex-col gap-0.5 px-4 py-3', i > 0 && 'border-s')}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <ul className="divide-y">
                {data.lines.map((l) => (
                  <li
                    key={`${l.ref}:${l.amount}:${l.orderNumber ?? ''}`}
                    className="flex items-center gap-3 px-4 py-2.5"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate font-medium text-foreground">
                        {l.orderNumber ? (
                          <Link
                            to="/orders"
                            search={{ status: 'all', order: l.orderNumber }}
                            className="hover:underline"
                          >
                            #{l.orderNumber}
                          </Link>
                        ) : (
                          l.ref
                        )}
                      </span>
                      <span
                        className={cn(
                          'text-xs text-muted-foreground',
                          l.status !== 'paid' && 'text-warning-foreground',
                        )}
                      >
                        {STATUS[l.status] ?? l.status}
                        {l.orderNumber ? ` · ${l.ref}` : ''}
                        {l.fee > 0 && ` · ${money(l.fee)} fee`}
                      </span>
                    </span>
                    <span className="font-medium tabular-nums">{money(l.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
