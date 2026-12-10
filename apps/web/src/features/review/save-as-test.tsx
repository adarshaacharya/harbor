import type { TestChatTurn } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { createTestFromTurns, testChatsQuery } from '@/lib/api'

/** Keeps a chat that went well (Try it, a practice chat) as a test, so a later edit can't quietly break it. */
export function SaveAsTest({ turns, className }: { turns: TestChatTurn[]; className?: string }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: () => createTestFromTurns(turns),
    onSuccess: () => {
      toast.success('Saved as a test')
      void queryClient.invalidateQueries({ queryKey: testChatsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Button
      size="sm"
      variant="ghost"
      className={className}
      disabled={save.isPending || save.isSuccess || !turns.some((t) => t.role === 'user')}
      onClick={() => save.mutate()}
    >
      <FlaskConical data-icon="inline-start" />
      {save.isSuccess ? 'Saved' : 'Save as test'}
    </Button>
  )
}
