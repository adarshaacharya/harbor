import type { ChangeItem } from '@harbor/shared'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useAbility } from '@/hooks/use-ability'
import { changeBatchQuery, productChangesQuery, undoChange } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Undo (or Redo) a batch, then refresh what it touched: products, the shop page, its history. */
async function undo(queryClient: QueryClient, batchId: string, ids?: string[]) {
  const result = await undoChange(batchId, ids)
  await queryClient.invalidateQueries()
  return result
}

/** "Put back 11 of 12" with what was left alone, as one line. */
const skippedLine = (skipped: string[]) =>
  skipped.length ? `Not undone, changed since: ${skipped.slice(0, 3).join('; ')}${skipped.length > 3 ? '…' : ''}` : ''

/**
 * A save's toast, with Undo when it changed something. Undo's own toast has Redo, so neither needs a confirm.
 */
export function savedToast(queryClient: QueryClient, message: string, changeId?: string) {
  if (!changeId) return void toast.success(message)
  const again = (batchId: string, redo: boolean) =>
    undo(queryClient, batchId).then(
      (r) =>
        toast.success(redo ? 'Done again' : 'Undone', {
          description: skippedLine(r.skipped) || undefined,
          action: { label: redo ? 'Undo' : 'Redo', onClick: () => void again(r.batchId, !redo) },
        }),
      (err: Error) => toast.error(err.message),
    )
  toast.success(message, { action: { label: 'Undo', onClick: () => void again(changeId, false) } })
}

/** Undo on a finished Ask card, after its line: "· Undo", then "· Undone · Redo". Nothing once it's too old. */
export function UndoLink({ batchId }: { batchId: string }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const { data: batch } = useQuery({ ...changeBatchQuery(batchId), enabled: canEdit })
  const run = useMutation({
    mutationFn: (id: string) => undo(queryClient, id),
    onSuccess: (r) => {
      const line = skippedLine(r.skipped)
      if (line) toast(line)
    },
    onError: (err) => toast.error(err.message),
  })
  if (!batch) return null
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs">
      ·{batch.undoneBy && ' Undone ·'}
      <button
        type="button"
        disabled={run.isPending}
        onClick={() => run.mutate(batch.undoneBy ?? batchId)}
        className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
      >
        {batch.undoneBy ? 'Redo' : 'Undo'}
      </button>
    </span>
  )
}

const ago = (at: string) => formatDistanceToNowStrict(new Date(at), { addSuffix: false })

/** A product's changes in the last 7 days, folded shut: one line each, with Undo or Redo. */
export function ChangeHistory({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false)
  const { data: items = [] } = useQuery({ ...productChangesQuery(productId), enabled: open })
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2 pb-8">
      <CollapsibleTrigger className="flex w-fit items-center gap-1 font-medium text-foreground">
        History
        <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {items.length === 0 ? (
          <p className="text-muted-foreground">No changes in the last 7 days.</p>
        ) : (
          <ul className="divide-y rounded-[10px] border">
            {items.map((item) => (
              <HistoryRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function HistoryRow({ item }: { item: ChangeItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const run = useMutation({
    // Undo puts back only this line; Redo undoes that undo.
    mutationFn: () => (item.undoneBy ? undo(queryClient, item.undoneBy) : undo(queryClient, item.batchId, [item.id])),
    onSuccess: (r) => {
      const line = skippedLine(r.skipped)
      if (line) toast(line)
    },
    onError: (err) => toast.error(err.message),
  })
  const { shown } = item
  return (
    <li className="group flex items-baseline gap-3 px-2.5 py-2">
      <span className={cn('min-w-0 flex-1', item.undoneBy && 'text-muted-foreground line-through')}>
        <span className="text-muted-foreground">{shown.field}</span>{' '}
        <span className="tabular-nums">
          {shown.from} → {shown.to}
        </span>
        {shown.option && <span className="text-muted-foreground"> · {shown.option}</span>}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {item.by ?? 'A teammate'}
        {item.via === 'ask' ? ', via Ask' : ''} · {ago(item.at)}
      </span>
      {canEdit && (
        <button
          type="button"
          disabled={run.isPending}
          onClick={() => run.mutate()}
          className="shrink-0 text-xs font-medium text-foreground underline-offset-2 group-hover:visible hover:underline disabled:opacity-50 md:invisible md:focus-visible:visible"
        >
          {item.undoneBy ? 'Redo' : 'Undo'}
        </button>
      )}
    </li>
  )
}
