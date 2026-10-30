import type { AiDayStory } from '@omni/shared'
import { formatMoney } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { channelMeta } from '@/features/inbox/channel'
import { aiDayStoryQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const DOT = {
  customer: 'bg-border',
  ai: 'bg-muted-foreground/50',
  team: 'bg-primary/60',
  event: 'bg-warning',
} as const

/** One chat's day, step by step: what the customer said, what the AI did and why, and what the team did. */
export function StoryBody({
  conversationId,
  days,
  tz,
  onClose,
}: {
  conversationId: string
  days: number
  tz: string
  onClose?: () => void
}) {
  const { data, isPending } = useQuery(aiDayStoryQuery(conversationId, days, tz))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b px-5">
        <span className="truncate text-sm font-semibold text-foreground">{data?.name ?? ' '}</span>
        {data?.channel && <span className="text-xs text-muted-foreground">{channelMeta[data.channel].label}</span>}
        <div className="flex-1" />
        <Button asChild size="sm" variant="outline">
          <Link to="/inbox/$conversationId" params={{ conversationId }}>
            Open chat
          </Link>
        </Button>
        {onClose && (
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {isPending || !data ? (
          <Skeleton className="h-40 rounded-xl" />
        ) : data.items.length === 0 ? (
          <p className="text-muted-foreground">Nothing happened in this chat in this time.</p>
        ) : (
          <ol className="flex flex-col">
            {data.items.map((item, i) => (
              <li key={item.id} className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-3 pb-4">
                {i < data.items.length - 1 && <span className="absolute start-[7px] top-4 bottom-0 w-px bg-border" />}
                <span
                  className={cn(
                    'relative mt-1 ms-[3px] size-[9px] rounded-full',
                    item.kind === 'reply_stopped'
                      ? 'bg-destructive'
                      : item.kind === 'order_placed'
                        ? 'bg-success'
                        : DOT[item.who],
                  )}
                />
                <Step item={item} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

/** The story as a sheet, on phones. */
export function StorySheet({
  conversationId,
  days,
  tz,
  onClose,
}: {
  conversationId: string | null
  days: number
  tz: string
  onClose: () => void
}) {
  return (
    <Sheet open={conversationId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 p-0 text-[13px] sm:max-w-md [&>button:last-child]:hidden">
        <SheetTitle className="sr-only">Chat story</SheetTitle>
        {conversationId && <StoryBody conversationId={conversationId} days={days} tz={tz} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  )
}

function Step({ item }: { item: AiDayStory['items'][number] }) {
  const time = format(new Date(item.at), 'HH:mm')
  const label = (who: string) => <span className="text-[11px] text-muted-foreground">{`${time} · ${who}`}</span>
  if (item.who === 'customer') {
    return (
      <span className="flex flex-col gap-0.5">
        {label('Customer')}
        <span className="text-pretty text-foreground">“{item.text}”</span>
      </span>
    )
  }
  if (item.who === 'ai' || item.who === 'team') {
    return (
      <span className="flex flex-col gap-0.5">
        {label(item.who === 'ai' ? 'AI' : 'Team')}
        <span className="text-pretty text-foreground/85">{item.text}</span>
      </span>
    )
  }
  const d = item.data ?? {}
  switch (item.kind) {
    case 'reply_stopped':
      return (
        <span className="flex flex-col gap-1">
          {label('Reply stopped')}
          <span className="text-pretty text-foreground/85">
            {item.text}. It wrote <s className="text-destructive decoration-destructive/40">{d.original}</s> and rewrote
            it.
          </span>
        </span>
      )
    case 'handed_over':
      return (
        <span className="flex flex-col gap-1">
          {label('Handed to you')}
          <span className="text-pretty text-foreground/85">{d.reason ?? item.text}</span>
        </span>
      )
    case 'order_placed':
      return (
        <span className="flex flex-col gap-1.5">
          {label('Order placed')}
          <span className="text-foreground/85">
            Order #{d.orderNumber} · {item.text}
            {d.total != null && d.currency ? ` · ${formatMoney(d.total, d.currency)}` : ''}
          </span>
          <span>
            <Button asChild size="sm">
              <Link to="/orders" search={{ status: 'all', order: d.orderNumber }}>
                Open order
              </Link>
            </Button>
          </span>
        </span>
      )
    case 'quiet':
      return (
        <span className="flex flex-col gap-0.5">
          {label('Stayed quiet')}
          <span className="text-muted-foreground">Nothing to answer</span>
        </span>
      )
    case 'payment_link':
      return (
        <span className="flex flex-col gap-0.5">
          {label('Payment details sent')}
          <span className="text-foreground/85">Order #{d.orderNumber}</span>
        </span>
      )
    case 'follow_up':
      return (
        <span className="flex flex-col gap-0.5">
          {label('Follow-up planned')}
          <span className="text-foreground/85">{item.text}</span>
        </span>
      )
    default:
      return (
        <span className="flex flex-col gap-0.5">
          {label('Draft')}
          <span className="text-foreground/85">
            {item.kind === 'draft_rejected'
              ? 'A teammate discarded the draft'
              : item.kind === 'draft_edited'
                ? 'A teammate edited the draft'
                : 'A teammate sent the draft'}
          </span>
        </span>
      )
  }
}
