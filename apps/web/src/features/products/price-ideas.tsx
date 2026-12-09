import { formatMoney, type PriceSuggestion } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { savedToast } from '@/features/changes/undo'
import { useAbility } from '@/hooks/use-ability'
import { answerPriceIdea, priceIdeasQuery } from '@/lib/api'

/** New prices a routine suggested (Palisade's repricing cards): nothing changes until the owner applies one. */
export function PriceIdeas() {
  const canEdit = useAbility().can('update', 'Product')
  const { data: ideas = [] } = useQuery({ ...priceIdeasQuery, enabled: canEdit })
  if (!canEdit || !ideas.length) return null
  return (
    <section aria-label="Price ideas" className="flex flex-col gap-1.5 px-4 pt-3 md:px-6">
      <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Price ideas</h2>
      <ul className="divide-y overflow-hidden rounded-[10px] border text-[13px]">
        {ideas.map((idea) => (
          <Idea key={idea.id} idea={idea} />
        ))}
      </ul>
    </section>
  )
}

function Idea({ idea }: { idea: PriceSuggestion }) {
  const queryClient = useQueryClient()
  const answer = useMutation({
    mutationFn: (a: 'apply' | 'dismiss') => answerPriceIdea(idea.id, a),
    onSuccess: (r, a) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      if (a === 'apply')
        savedToast(queryClient, `${idea.name} now ${formatMoney(idea.price, idea.currency)}`, r.changeId)
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          <Link
            to="/products/$productId"
            params={{ productId: idea.productId }}
            className="font-medium hover:underline"
          >
            {idea.name}
          </Link>{' '}
          <span className="text-muted-foreground tabular-nums">
            {formatMoney(idea.current, idea.currency)} → {formatMoney(idea.price, idea.currency)}
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">{idea.reason}</span>
      </span>
      <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate('dismiss')}>
        Dismiss
      </Button>
      <Button size="sm" variant="outline" disabled={answer.isPending} onClick={() => answer.mutate('apply')}>
        Apply
      </Button>
    </li>
  )
}
