import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { duplicatesQuery, mergeContact } from '@/lib/api'

/**
 * Customers who look like one person (the same phone or email), found by WhatsApp and again by Instagram or typed
 * in by hand. Merging keeps the older record and moves the other's chats, orders and the rest into it.
 */
export function DuplicatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const { data: pairs } = useQuery({ ...duplicatesQuery, enabled: open })
  const merge = useMutation({
    mutationFn: (pair: { keep: string; merge: string }) => mergeContact(pair.merge, pair.keep),
    onSuccess: () => {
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
            {pairs.map((p) => (
              <li key={`${p.keep.id}-${p.merge.id}`} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {p.keep.name ?? 'No name'} · {p.merge.name ?? 'No name'}
                  </span>
                  <span className="text-xs text-muted-foreground">Same {p.reason}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={merge.isPending}
                  onClick={() => merge.mutate({ keep: p.keep.id, merge: p.merge.id })}
                >
                  Merge
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
