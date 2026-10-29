import { chatIssueLabel } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Flag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { chatReviewQuery, setReviewVerdict } from '@/lib/api'

/**
 * What a quality check found in this chat, while nobody has looked at it: the problems by AI reply, and two
 * answers. "Done" clears it; "Not a problem" clears it and the checker stops flagging the same thing.
 */
export function ReviewBanner({ conversationId, canUpdate }: { conversationId: string; canUpdate: boolean }) {
  const queryClient = useQueryClient()
  const { data: review } = useQuery(chatReviewQuery(conversationId))
  const answer = useMutation({
    mutationFn: (verdict: 'done' | 'wrong') => setReviewVerdict(review?.id ?? '', verdict),
    onSuccess: () => {
      for (const key of ['chat-review', 'conversation-list', 'conversation-counts', 'conversation', 'quality-summary'])
        void queryClient.invalidateQueries({ queryKey: [key] })
    },
  })
  if (!review?.flagged || review.verdict) return null

  return (
    <div className="flex shrink-0 flex-col gap-2 border-b bg-warning/6 px-4 py-3 text-[13px]">
      <div className="flex items-start gap-2">
        <Flag className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-medium text-foreground">
            The AI may have got this chat wrong{review.score ? ` · ${review.score}/5` : ''}
          </p>
          {review.issues.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-muted-foreground">
              {review.issues.map((i) => (
                <li key={`${i.reply}-${i.problem}`}>
                  <span className="text-foreground">{chatIssueLabel[i.kind]}</span> (reply {i.reply}): {i.problem}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{review.summary}</p>
          )}
        </div>
      </div>
      {canUpdate && (
        <div className="flex gap-2 ps-5.5">
          <Button size="sm" variant="outline" disabled={answer.isPending} onClick={() => answer.mutate('done')}>
            Done
          </Button>
          <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate('wrong')}>
            Not a problem
          </Button>
        </div>
      )}
    </div>
  )
}
