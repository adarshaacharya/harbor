import type { PostAccount, PostChannel } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { postInsightsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CHANNEL_ICON, CHANNEL_TINT } from './composer'

const KIND: Record<PostChannel, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook Page',
  telegram: 'Telegram channel',
}

/** Where a problem gets fixed: Telegram's bot, or the chat channel the account comes with. */
const FIX: Record<PostChannel, '/settings/telegram' | '/settings/channels'> = {
  instagram: '/settings/channels',
  facebook: '/settings/channels',
  telegram: '/settings/telegram',
}

/**
 * Every account the shop posts to: ready, or what to fix and where. Facebook and Instagram come with their chat
 * channel; a Telegram channel shows up by itself once the shop's bot is made an admin there.
 */
export function PostAccounts({ accounts }: { accounts: PostAccount[] }) {
  const { data } = useQuery(postInsightsQuery('7d'))
  const followers = (id: string) => data?.accounts.find((a) => a.accountId === id)?.followers
  return (
    <div className="flex max-w-3xl flex-col gap-6 px-4 pt-1 pb-10 md:px-6">
      {accounts.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {accounts.map((a) => {
            const Icon = CHANNEL_ICON[a.channel]
            const count = followers(a.accountId)
            return (
              <li
                key={a.accountId}
                className={cn('flex items-center gap-3 px-4 py-3', a.problem && 'bg-destructive/[0.03]')}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <Icon className={cn('size-4.5', CHANNEL_TINT[a.channel])} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-medium text-foreground">{a.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {KIND[a.channel]}
                    {count != null &&
                      ` · ${count.toLocaleString()} ${a.channel === 'telegram' ? 'subscribers' : 'followers'}`}
                  </span>
                </span>
                {a.problem ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-destructive">
                      <CircleAlert className="size-3.5 shrink-0" />
                      <span className="truncate">{a.problem}</span>
                    </span>
                    <Button asChild variant="outline" size="sm">
                      <Link to={FIX[a.channel]}>Fix</Link>
                    </Button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs text-success-foreground">
                    <CircleCheck className="size-3.5" />
                    Ready
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-foreground">Add an account</h2>
        <div className="grid gap-2.5 @min-[640px]/posts:grid-cols-2">
          <AddCard
            channel="instagram"
            title="Instagram or Facebook Page"
            text="Connect it under Channels; it posts and answers chats."
            to="/settings/channels"
            action="Connect"
          />
          <AddCard
            channel="telegram"
            title="Telegram channel"
            text="Make your shop’s bot an admin of the channel. It shows up here by itself."
            to="/settings/telegram"
            action="Set up the bot"
          />
        </div>
      </section>
    </div>
  )
}

function AddCard({
  channel,
  title,
  text,
  to,
  action,
}: {
  channel: PostChannel
  title: string
  text: string
  to: '/settings/channels' | '/settings/telegram'
  action: string
}) {
  const Icon = CHANNEL_ICON[channel]
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <span className="flex items-center gap-2 font-medium text-foreground">
        <Icon className={cn('size-4', CHANNEL_TINT[channel])} />
        {title}
      </span>
      <p className="text-xs text-pretty text-muted-foreground">{text}</p>
      <Button asChild variant="outline" size="sm" className="self-start">
        <Link to={to}>{action}</Link>
      </Button>
    </div>
  )
}
