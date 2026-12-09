import type { PostAccount, PostAccountNetwork, PostChannel } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { postInsightsQuery, postsQuery, removePostAccount } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CHANNEL_ICON, CHANNEL_TINT } from './composer'
import { ConnectAccount } from './connect-account'

const KIND: Record<PostChannel, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook Page',
  telegram: 'Telegram channel',
  threads: 'Threads',
  x: 'X',
  pinterest: 'Pinterest',
}

/** Where a Facebook, Instagram or Telegram problem gets fixed: Telegram's bot, or the chat channel. */
const FIX: Partial<Record<PostChannel, '/settings/telegram' | '/settings/channels'>> = {
  instagram: '/settings/channels',
  facebook: '/settings/channels',
  telegram: '/settings/telegram',
}

const KEYED: { network: PostAccountNetwork; title: string; text: string }[] = [
  { network: 'threads', title: 'Threads', text: 'Paste a token from your Threads app.' },
  { network: 'x', title: 'X', text: 'Paste the keys from your X app. X charges per post.' },
  { network: 'pinterest', title: 'Pinterest', text: 'Paste your Pinterest app’s ID and secret, then pick a board.' },
]

/**
 * Every account the shop posts to: ready, or what to fix and where. Facebook and Instagram come with their chat
 * channel; a Telegram channel shows up by itself once the shop's bot is made an admin there.
 */
export function PostAccounts({ accounts }: { accounts: PostAccount[] }) {
  const { data } = useQuery(postInsightsQuery('7d'))
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState<PostAccountNetwork | null>(null)
  const remove = useMutation({
    mutationFn: (a: PostAccount) => removePostAccount(a.accountId),
    onSuccess: (_, a) => {
      toast.success(`Removed ${a.name}`)
      void queryClient.invalidateQueries({ queryKey: postsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  const followers = (id: string) => data?.accounts.find((a) => a.accountId === id)?.followers
  return (
    <div className="flex max-w-3xl flex-col gap-6 px-4 pt-1 pb-10 md:px-6">
      {accounts.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {accounts.map((a) => {
            const Icon = CHANNEL_ICON[a.channel]
            const count = followers(a.accountId)
            const fix = FIX[a.channel]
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
                    {fix && (
                      <Button asChild variant="outline" size="sm">
                        <Link to={fix}>Fix</Link>
                      </Button>
                    )}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs text-success-foreground">
                    <CircleCheck className="size-3.5" />
                    Ready
                  </span>
                )}
                {a.ownKeys && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${a.name}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(a)}
                  >
                    <Trash2 />
                  </Button>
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
          {KEYED.map((k) => (
            <AddCard
              key={k.network}
              channel={k.network}
              title={k.title}
              text={k.text}
              action="Add"
              onAdd={() => setAdding(k.network)}
            />
          ))}
        </div>
      </section>
      <Dialog open={adding !== null} onOpenChange={(open) => !open && setAdding(null)}>
        <DialogContent className="sm:max-w-md">
          {adding && <ConnectAccount key={adding} network={adding} onDone={() => setAdding(null)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AddCard({
  channel,
  title,
  text,
  to,
  action,
  onAdd,
}: {
  channel: PostChannel
  title: string
  text: string
  to?: '/settings/channels' | '/settings/telegram'
  action: string
  onAdd?: () => void
}) {
  const Icon = CHANNEL_ICON[channel]
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <span className="flex items-center gap-2 font-medium text-foreground">
        <Icon className={cn('size-4', CHANNEL_TINT[channel])} />
        {title}
      </span>
      <p className="text-xs text-pretty text-muted-foreground">{text}</p>
      {to ? (
        <Button asChild variant="outline" size="sm" className="self-start">
          <Link to={to}>{action}</Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="self-start" onClick={onAdd}>
          {action}
        </Button>
      )}
    </div>
  )
}
