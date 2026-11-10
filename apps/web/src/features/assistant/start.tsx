import { useQuery } from '@tanstack/react-query'
import { MessageCircle, PackageX, ShoppingBag } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { conversationCountsQuery, orderCountsQuery, productsSummaryQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'

/** "Good afternoon, Adarsha": a new chat on the assistant page opens on this. */
export function Greeting() {
  const { data: session } = authClient.useSession()
  const first = session?.user.name?.trim().split(/\s+/)[0]
  const hour = new Date().getHours()
  const part = hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  return (
    <h1 className="text-center text-2xl font-semibold tracking-[-0.02em] text-foreground">
      {first ? `${part}, ${first}` : part}
    </h1>
  )
}

type Suggestion = { label: string; ask: string; icon?: ReactNode }

/** Questions that are always worth asking; today's shop comes first. */
const STARTERS: Suggestion[] = [
  { label: 'How were sales this week?', ask: 'How were sales this week?' },
  { label: 'Chart my sales by category', ask: 'Chart my sales by category this month' },
  { label: 'Every Friday, tell me what sold slowly', ask: 'Every Friday, tell me what sold slowly' },
]

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * What's worth asking now: today's shop first (chats waiting, orders to confirm, stock running out, from the same
 * counts as the menu's badges, so no AI call), then the usual starters. Picking one asks it.
 */
export function Suggestions({ onPick, wrap }: { onPick: (ask: string) => void; wrap?: boolean }) {
  const { data: chats } = useQuery(conversationCountsQuery())
  const { data: orders } = useQuery(orderCountsQuery)
  const { data: products } = useQuery(productsSummaryQuery)
  const today: Suggestion[] = []
  if (chats?.needsYou)
    today.push({
      label: `${plural(chats.needsYou, 'chat needs', 'chats need')} you`,
      ask: 'Which chats are waiting for me, and what does each customer want?',
      icon: <MessageCircle />,
    })
  if (orders?.pending)
    today.push({
      label: `${plural(orders.pending, 'order', 'orders')} to confirm`,
      ask: 'Show the orders I still need to confirm',
      icon: <ShoppingBag />,
    })
  const low = (products?.lowVariants ?? 0) + (products?.outVariants ?? 0)
  if (low)
    today.push({
      label: `${plural(low, 'size', 'sizes')} low on stock`,
      ask: 'What is running low or sold out?',
      icon: <PackageX />,
    })
  return (
    <div
      className={cn(
        'flex gap-2',
        wrap ? 'flex-wrap justify-center' : 'scrollbar-none overflow-x-auto overscroll-x-contain',
      )}
    >
      {[...today, ...STARTERS].map((s) => (
        <Button
          key={s.label}
          variant="outline"
          size="sm"
          className={cn('shrink-0 rounded-full font-normal', s.icon && 'text-foreground [&_svg]:text-primary')}
          onClick={() => onPick(s.ask)}
        >
          {s.icon}
          {s.label}
        </Button>
      ))}
    </div>
  )
}
