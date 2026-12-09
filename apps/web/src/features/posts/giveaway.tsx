import type { Post } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Gift } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAbility } from '@/hooks/use-ability'
import { drawGiveaway, giveawayDrawsQuery } from '@/lib/api'

/**
 * A giveaway on a posted Facebook or Instagram post: one commenter picked at random by the app, optionally only from
 * comments with given words ("done", a friend's tag). Every draw stays listed, so drawing again shows.
 */
export function Giveaway({ post }: { post: Post }) {
  const queryClient = useQueryClient()
  const canDraw = useAbility().can('update', 'Workspace')
  const [words, setWords] = useState('')
  const { data: draws = [] } = useQuery(giveawayDrawsQuery(post.id))
  const draw = useMutation({
    mutationFn: () => drawGiveaway(post.id, words.trim() || undefined),
    onSuccess: (d) => {
      toast.success(d.winner ? `Winner: ${d.winner.name ?? 'a commenter'}` : 'Nobody entered yet')
      void queryClient.invalidateQueries({ queryKey: giveawayDrawsQuery(post.id).queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!post.results.some((r) => r.externalId && (r.channel === 'facebook' || r.channel === 'instagram'))) return null

  return (
    <section aria-label="Giveaway" className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">Giveaway</h3>
      {canDraw && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            draw.mutate()
          }}
        >
          <Input
            aria-label="Comment must include"
            placeholder="Comment must include (optional)"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            className="h-8"
          />
          <Button type="submit" size="sm" variant="outline" disabled={draw.isPending}>
            <Gift data-icon="inline-start" />
            Pick a winner
          </Button>
        </form>
      )}
      {draws.length > 0 && (
        <ul aria-label="Draws" className="flex flex-col divide-y rounded-lg border text-[13px]">
          {draws.map((d) => (
            <li key={d.id} className="flex flex-col gap-0.5 px-3.5 py-2.5">
              <span className="font-medium">{d.winner ? (d.winner.name ?? 'A commenter') : 'Nobody entered'}</span>
              {d.winner?.comment && <span className="truncate text-muted-foreground">“{d.winner.comment}”</span>}
              <span className="text-xs text-muted-foreground">
                From {d.entries} {d.entries === 1 ? 'person' : 'people'}
                {d.mustInclude && ` saying “${d.mustInclude}”`} ·{' '}
                {formatDistanceToNowStrict(new Date(d.createdAt), { addSuffix: true })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
