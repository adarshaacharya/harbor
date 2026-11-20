import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Star } from 'lucide-react'
import { productReviewsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

function Stars({ value }: { value: number }) {
  return (
    <span className="flex gap-px" role="img" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={cn('size-3', n <= Math.round(value) ? 'fill-warning text-warning' : 'text-faint-foreground')}
        />
      ))}
    </span>
  )
}

/** What customers said about this product in chat, newest first; nothing until someone reviews it. */
export function ProductReviews({ productId }: { productId: string }) {
  const { data } = useQuery(productReviewsQuery(productId))
  if (!data?.count) return null
  return (
    <section aria-labelledby="product-reviews" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 id="product-reviews" className="font-semibold text-foreground">
          Reviews
        </h2>
        {data.average !== null && <Stars value={data.average} />}
        <span className="text-xs text-muted-foreground">
          {data.average?.toFixed(1)} · {data.count}
        </span>
      </div>
      <ul className="divide-y rounded-lg border">
        {data.items.map((r) => (
          <li key={r.id} className="flex flex-col gap-1 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Stars value={r.rating} />
              <span>{r.customer ?? 'A customer'}</span>
              <span>· {formatDistanceToNowStrict(new Date(r.createdAt), { addSuffix: true })}</span>
              {r.conversationId && (
                <Link
                  to="/inbox/$conversationId"
                  params={{ conversationId: r.conversationId }}
                  className="ms-auto hover:text-foreground"
                >
                  Chat
                </Link>
              )}
            </div>
            {r.text && <p className="text-foreground">{r.text}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}
