import type { SocialCommentItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { EyeOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { hideComment, recentCommentsQuery, replyToComment } from '@/lib/api'
import { Empty } from './parts'

/** What the comment rules did with it, in a few words. */
const DM: Record<SocialCommentItem['dmStatus'], string | null> = {
  sent: 'DM sent',
  failed: 'DM failed',
  held: 'DM waits for you',
  team: 'Handed to the team',
  skipped: null,
}

/**
 * Comments on the shop's Facebook and Instagram posts (Buffer's, Sprout's comment inbox): what the rules did with
 * each, and a teammate's own public reply or hide for the rest.
 */
export function PostComments() {
  const { data: comments, isPending } = useQuery(recentCommentsQuery)
  if (isPending) return <Skeleton className="mx-4 h-32 rounded-lg md:mx-6" />
  if (!comments?.length)
    return <Empty title="No comments yet" text="Comments on your Facebook and Instagram posts show here." />
  return (
    <ul className="mx-4 flex flex-col divide-y overflow-hidden rounded-xl border md:mx-6">
      {comments.map((c) => (
        <CommentRow key={c.id} comment={c} />
      ))}
    </ul>
  )
}

function CommentRow({ comment: c }: { comment: SocialCommentItem }) {
  const queryClient = useQueryClient()
  const canAct = useAbility().can('create', 'Message')
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const refresh = () => void queryClient.invalidateQueries({ queryKey: recentCommentsQuery.queryKey })
  const reply = useMutation({
    mutationFn: () => replyToComment(c.id, text.trim()),
    onSuccess: () => {
      setReplying(false)
      setText('')
      toast.success('Replied')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const hide = useMutation({
    mutationFn: () => hideComment(c.id, !c.hidden),
    onSuccess: () => {
      toast.success(c.hidden ? 'Shown again' : 'Hidden')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const dm = DM[c.dmStatus]
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex items-baseline gap-2">
        <span className="font-medium text-foreground">{c.fromName ?? 'Someone'}</span>
        <span className="text-xs text-muted-foreground">
          {c.channel === 'instagram' ? 'Instagram' : 'Facebook'} ·{' '}
          {formatDistanceToNowStrict(new Date(c.createdAt), { addSuffix: true })}
        </span>
        <span className="flex-1" />
        {c.hidden && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <EyeOff className="size-3" />
            Hidden
          </span>
        )}
        {dm && (
          <span className={c.dmStatus === 'failed' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
            {dm}
            {c.ruleName ? ` · ${c.ruleName}` : ''}
          </span>
        )}
      </div>
      <p className={c.hidden ? 'text-muted-foreground line-through' : 'text-foreground'}>{c.text}</p>
      {c.reply && <p className="border-s-2 ps-2.5 text-muted-foreground">You: {c.reply}</p>}
      {replying ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) reply.mutate()
          }}
        >
          <Input
            aria-label={`Reply to ${c.fromName ?? 'comment'}`}
            autoFocus
            value={text}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a public reply"
            className="h-8"
          />
          <Button type="submit" size="sm" disabled={!text.trim() || reply.isPending}>
            Reply
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setReplying(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        canAct && (
          <div className="flex gap-1">
            {!c.reply && (
              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setReplying(true)}>
                Reply
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              disabled={hide.isPending}
              onClick={() => hide.mutate()}
            >
              {c.hidden ? 'Show' : 'Hide'}
            </Button>
            {c.conversationId && (
              <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                <Link to="/inbox/$conversationId" params={{ conversationId: c.conversationId }}>
                  Open chat
                </Link>
              </Button>
            )}
          </div>
        )
      )}
    </li>
  )
}
