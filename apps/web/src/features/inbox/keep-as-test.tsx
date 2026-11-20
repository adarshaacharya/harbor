import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { createTestChat, testChatsQuery } from '@/lib/api'

/**
 * Keeps this chat as a test, up to the customer's last message: from then on, every test run checks the AI still
 * answers it well. Say what a good reply would do, or leave it for the AI to write from the chat.
 */
export function KeepAsTestDialog({
  conversationId,
  open,
  onOpenChange,
}: {
  conversationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [expect, setExpect] = useState('')
  const keep = useMutation({
    mutationFn: () => createTestChat({ conversationId, expect: expect.trim() || undefined }),
    onSuccess: () => {
      toast.success('Kept as a test')
      void queryClient.invalidateQueries({ queryKey: testChatsQuery.queryKey })
      onOpenChange(false)
    },
    onError: (err) => toast.error(err.message),
  })
  const tooShort = expect.trim().length > 0 && expect.trim().length < 5
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="text-[13px] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Keep as test</DialogTitle>
        </DialogHeader>
        <Textarea
          autoFocus
          aria-label="A good reply would"
          placeholder="A good reply would… (leave empty and the AI writes it)"
          maxLength={300}
          value={expect}
          onChange={(e) => setExpect(e.target.value)}
          className="min-h-20 text-[13px]"
        />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={keep.isPending || tooShort} onClick={() => keep.mutate()}>
            Keep
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
