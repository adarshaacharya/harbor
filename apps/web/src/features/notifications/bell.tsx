import type { NotificationItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  AtSign,
  BadgeCheck,
  Bell,
  Gauge,
  Hand,
  ListChecks,
  Megaphone,
  MessageCircleQuestion,
  Repeat,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Target,
  TrendingUp,
  TriangleAlert,
  UserPlus,
} from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { markNotificationsRead, notificationsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { describeNotification, notificationTarget } from './describe'

const kindStyle = {
  mention: { icon: AtSign, tone: 'bg-warning/15 text-warning-foreground' },
  assigned: { icon: UserPlus, tone: 'bg-primary/12 text-primary' },
  handover: { icon: Hand, tone: 'bg-muted text-muted-foreground' },
  buying: { icon: ShoppingCart, tone: 'bg-success/15 text-success-foreground' },
  order: { icon: ShoppingBag, tone: 'bg-success/15 text-success-foreground' },
  payment: { icon: BadgeCheck, tone: 'bg-success/15 text-success-foreground' },
  goal: { icon: Target, tone: 'bg-muted text-muted-foreground' },
  question: { icon: MessageCircleQuestion, tone: 'bg-ai-soft text-ai' },
  approval: { icon: ShieldCheck, tone: 'bg-ai-soft text-ai' },
  routine: { icon: Repeat, tone: 'bg-muted text-muted-foreground' },
  usage: { icon: Gauge, tone: 'bg-warning/15 text-warning-foreground' },
  setup: { icon: TriangleAlert, tone: 'bg-warning/15 text-warning-foreground' },
  ai_failing: { icon: TriangleAlert, tone: 'bg-destructive/10 text-destructive' },
  post: { icon: Megaphone, tone: 'bg-muted text-muted-foreground' },
  job: { icon: ListChecks, tone: 'bg-muted text-muted-foreground' },
  target: { icon: Target, tone: 'bg-warning/15 text-warning-foreground' },
  trends: { icon: TrendingUp, tone: 'bg-ai-soft text-ai' },
} as const

/** Mentions, chats assigned to you, AI handovers and new AI orders. */
export function NotificationBell({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const { data } = useQuery(notificationsQuery)
  const unread = data?.unread ?? 0
  const markRead = useMutation({
    mutationFn: (ids?: string[]) => markNotificationsRead(ids),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          className={cn(
            'relative flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground',
            className,
          )}
        >
          <Bell className="size-4" />
          {/* A dot, not a count: Home's number is the one that counts what waits on you. */}
          {unread > 0 && (
            <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-background" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(380px,calc(100vw-24px))] gap-0 p-0">
        <div className="flex h-11 items-center justify-between border-b ps-4 pe-2">
          <span className="font-semibold">Notifications</span>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markRead.mutate(undefined)}
              className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              Mark all read
            </button>
          )}
        </div>
        {data && data.items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-8 py-10 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Bell className="size-4.5" />
            </span>
            <p className="font-medium">You're all caught up</p>
            <p className="text-xs text-muted-foreground">Anything that needs you shows up here.</p>
          </div>
        ) : (
          <ul className="max-h-[min(480px,70vh)] overflow-y-auto py-1">
            {data?.items.map((n) => (
              <NotificationRow
                key={n.id}
                item={n}
                onOpen={() => {
                  if (!n.read) markRead.mutate([n.id])
                  setOpen(false)
                }}
              />
            ))}
          </ul>
        )}
        <Link
          to="/settings/notifications"
          onClick={() => setOpen(false)}
          className="flex h-10 items-center gap-2 border-t px-4 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Settings2 className="size-3.5" />
          Sound and pop-up settings
        </Link>
      </PopoverContent>
    </Popover>
  )
}

function NotificationRow({ item, onOpen }: { item: NotificationItem; onOpen: () => void }) {
  const navigate = useNavigate()
  const { title, body } = describeNotification(item)
  const { icon: Icon, tone } = kindStyle[item.kind]
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          onOpen()
          void navigate(notificationTarget(item))
        }}
        className="flex w-full gap-3 px-4 py-2.5 text-start transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
      >
        <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', tone)}>
          <Icon className="size-3.5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn('text-[13px] leading-snug', item.read ? 'text-muted-foreground' : 'font-medium')}>
            {title}
          </span>
          {body && (
            <span dir="auto" className="line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">
              {body}
            </span>
          )}
          <time dateTime={item.createdAt} className="text-[11px] text-faint-foreground">
            {formatDistanceToNowStrict(new Date(item.createdAt), { addSuffix: true })}
          </time>
        </span>
        {!item.read && (
          <span className="mt-2 size-2 shrink-0 rounded-full bg-primary">
            <span className="sr-only">Unread</span>
          </span>
        )}
      </button>
    </li>
  )
}
