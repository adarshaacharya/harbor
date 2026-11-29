import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { type DuplicatePair, duplicatesQuery, mergeContact } from '@/lib/api'

/**
 * Customers who look like one person (the same phone or email), found by WhatsApp and again by Instagram or typed
 * in by hand. Merging keeps the older record and moves the other's chats, orders and the rest into it. A phone or
 * email one of them only typed (not the WhatsApp number or address they write from) could be someone else's, so the
 * team says they're sure first: merged, they'd see each other's orders.
 */
export function DuplicatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const { data: pairs } = useQuery({ ...duplicatesQuery, enabled: open })
  const [checking, setChecking] = useState<string | null>(null)
  const merge = useMutation({
    mutationFn: ({ pair, sure }: { pair: DuplicatePair; sure: boolean }) =>
      mergeContact(pair.merge.id, pair.keep.id, sure),
    onSuccess: () => {
      setChecking(null)
      toast.success('Merged')
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Possible duplicates</DialogTitle>
          <DialogDescription>Merging keeps the first and moves the other’s chats and orders into it.</DialogDescription>
        </DialogHeader>
        {!pairs && <Skeleton className="h-24 w-full" />}
        {pairs?.length === 0 && (
          <p className="py-6 text-center text-[13px] text-muted-foreground">No duplicates found.</p>
        )}
        {pairs && pairs.length > 0 && (
          <ul className="flex max-h-96 flex-col divide-y overflow-y-auto rounded-xl border text-[13px]">
            {pairs.map((p) => {
              const key = `${p.keep.id}-${p.merge.id}`
              const proven = p.keep.proven && p.merge.proven
              const typed = [p.keep, p.merge].filter((c) => !c.proven).map((c) => c.name ?? 'One of them')
              return (
                <li key={key} className="flex flex-col gap-2 px-3.5 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {p.keep.name ?? 'No name'} · {p.merge.name ?? 'No name'}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Same {p.reason}
                        {!proven && ` · ${typed.join(' and ')} only typed it`}
                      </span>
                    </span>
                    {checking !== key && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={merge.isPending}
                        onClick={() => (proven ? merge.mutate({ pair: p, sure: false }) : setChecking(key))}
                      >
                        Merge
                      </Button>
                    )}
                  </div>
                  {checking === key && (
                    <div
                      role="alert"
                      className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2.5"
                    >
                      <p className="flex gap-2">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                        <span>
                          Anyone can type someone else’s {p.reason}. Merged, they see each other’s orders and chats.
                          Merge only if you know it’s one person.
                        </span>
                      </p>
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setChecking(null)}>
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={merge.isPending}
                          onClick={() => merge.mutate({ pair: p, sure: true })}
                        >
                          Merge anyway
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
