import { connectTelegramBody, type TelegramStatus } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BellRing, ExternalLink, MessageCircleQuestion, Send, Sun, Unplug } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { TelegramIcon } from '@/assets/brand-icons'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { ContactAvatar } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import {
  connectTelegram,
  disconnectTelegram,
  linkTelegram,
  telegramQuery,
  testTelegram,
  unlinkTelegram,
} from '@/lib/api'
import { AppCard, AppMark, ago, copy, Part, Steps } from './parts'

const mark = (
  <AppMark className="border-transparent bg-[#26A5E4] text-white [&_svg]:size-[60%]">
    <TelegramIcon />
  </AppMark>
)

const WHAT_YOU_GET = [
  { icon: MessageCircleQuestion, text: 'Ask about chats, orders, sales and stock, or say what to change.' },
  { icon: BellRing, text: 'Alerts: new orders to confirm, chats the AI hands to you, goals that need you.' },
  { icon: Sun, text: 'A morning summary of yesterday and what needs you today.' },
]

/** Telegram as a message app: the shop's own private bot, which each teammate links to their own chat. */
export function TelegramCard() {
  const { data } = useQuery(telegramQuery)
  const [open, setOpen] = useState(false)
  const linkedCount = data?.linked.length ?? 0
  const status = !data
    ? 'Loading…'
    : !data.bot
      ? 'Not connected'
      : !data.me.linked
        ? `@${data.bot.username} · link your Telegram`
        : `On · @${data.bot.username}${linkedCount > 1 ? ` · ${linkedCount} teammates` : ''}`

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <AppCard mark={mark} name="Telegram" line="Alerts and questions" status={status} on={Boolean(data?.me.linked)} />
      <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto sm:max-w-lg">
        <DialogHeader className="flex-row items-center gap-3 text-start">
          {mark}
          <div className="flex flex-col gap-0.5">
            <DialogTitle>Telegram</DialogTitle>
            <DialogDescription>Your team’s private bot. Customers never see it.</DialogDescription>
          </div>
        </DialogHeader>
        {data && <TelegramBody data={data} />}
      </DialogContent>
    </Dialog>
  )
}

function TelegramBody({ data }: { data: TelegramStatus }) {
  const canManage = useAbility().can('update', 'Workspace')
  if (!data.bot)
    return (
      <>
        <WhatYouGet />
        {canManage ? (
          <ConnectBot />
        ) : (
          <p className="text-muted-foreground">Ask the shop owner to connect a Telegram bot.</p>
        )}
      </>
    )
  return (
    <>
      {!data.me.linked && <WhatYouGet />}
      <YourTelegram username={data.bot.username} linked={data.me.linked} telegramName={data.me.telegramName} />
      {canManage && <Team linked={data.linked} />}
      {canManage && <TheBot username={data.bot.username} />}
    </>
  )
}

function WhatYouGet() {
  return (
    <ul className="flex flex-col gap-2.5">
      {WHAT_YOU_GET.map(({ icon: Icon, text }) => (
        <li key={text} className="flex gap-2.5 text-[13px]">
          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="text-pretty text-muted-foreground">{text}</span>
        </li>
      ))}
    </ul>
  )
}

function ConnectBot() {
  const queryClient = useQueryClient()
  const connect = useMutation({
    mutationFn: (token: string) => connectTelegram(token),
    onSuccess: ({ username }) => {
      toast.success(`Connected @${username}`)
      void queryClient.invalidateQueries({ queryKey: telegramQuery.queryKey })
    },
  })
  const form = useAppForm({
    defaultValues: { token: '' },
    validators: { onChange: connectTelegramBody },
    onSubmit: ({ value }) => connect.mutateAsync(value.token.trim()),
  })
  return (
    <Part title="Connect a bot · free, about a minute">
      <div className="flex flex-col gap-4 rounded-[10px] border p-4">
        <Steps
          steps={[
            <span key="open">
              In Telegram, open{' '}
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-primary hover:underline"
              >
                @BotFather
              </a>{' '}
              and send <code className="rounded bg-muted px-1 font-mono text-xs">/newbot</code>
            </span>,
            'Name it (e.g. “Your Shop Assistant”) and pick a username ending in “bot”.',
            'Paste the token it sends you.',
          ]}
        />
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3">
            <FieldGroup>
              <form.AppField name="token">
                {(field) => (
                  <field.PasswordField
                    label="Bot token"
                    autoComplete="off"
                    placeholder="123456789:AA…"
                    description="Checked with Telegram and stored encrypted."
                  />
                )}
              </form.AppField>
            </FieldGroup>
            <form.FormError error={connect.error} />
            <form.SubmitButton className="self-end">Connect bot</form.SubmitButton>
          </form>
        </form.AppForm>
      </div>
    </Part>
  )
}

/** Each teammate links their own Telegram, so the bot knows who is asking and what they may change. */
function YourTelegram({
  username,
  linked,
  telegramName,
}: {
  username: string
  linked: boolean
  telegramName: string | null
}) {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: telegramQuery.queryKey })
  const [link, setLink] = useState<{ url: string; code: string; minutes: number }>()
  const start = useMutation({ mutationFn: linkTelegram, onSuccess: setLink, onError: (e) => toast.error(e.message) })
  const unlink = useMutation({ mutationFn: () => unlinkTelegram(), onSuccess: refresh })
  // While the link is open, check every 2 seconds whether Start was pressed.
  useQuery({ ...telegramQuery, refetchInterval: link && !linked ? 2000 : false })
  const [wasLinked, setWasLinked] = useState(linked)
  if (wasLinked !== linked) {
    setWasLinked(linked)
    if (linked) {
      setLink(undefined)
      toast.success('Telegram linked')
    }
  }
  const test = useMutation({
    mutationFn: testTelegram,
    onSuccess: () => toast.success('Sent. Check Telegram.'),
    onError: (e) => toast.error(e.message),
  })

  return (
    <Part title="You">
      <div className="flex flex-col gap-3 rounded-[10px] border p-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex min-w-0 flex-[1_1_180px] flex-col">
            <span className="font-medium text-foreground">
              {linked ? `Linked${telegramName ? ` as ${telegramName}` : ''}` : 'Not linked yet'}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {link && !linked ? (
                <>
                  <Spinner className="size-3" />
                  Press Start in Telegram to finish…
                </>
              ) : linked ? (
                `Chat with @${username} to ask anything`
              ) : (
                `Link to get alerts from @${username}`
              )}
            </span>
          </span>
          {linked ? (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
                <Send data-icon="inline-start" />
                Send a test
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={`https://t.me/${username}`} target="_blank" rel="noreferrer">
                  Open chat
                  <ExternalLink data-icon="inline-end" />
                </a>
              </Button>
            </div>
          ) : link ? (
            <Button asChild size="sm">
              <a href={link.url} target="_blank" rel="noreferrer">
                Open Telegram
                <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          ) : (
            <Button size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
              Link my Telegram
            </Button>
          )}
        </div>
        {!linked && link && (
          <p className="flex flex-wrap items-center gap-1 border-t pt-3 text-xs text-muted-foreground">
            On another phone? Send
            <button
              type="button"
              title="Copy"
              onClick={() => copy(`/start ${link.code}`, 'Code')}
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground hover:bg-accent"
            >
              /start {link.code}
            </button>
            to @{username} · works for {link.minutes} minutes
          </p>
        )}
        {linked && (
          <button
            type="button"
            disabled={unlink.isPending}
            onClick={() => unlink.mutate()}
            className="self-start text-xs text-muted-foreground hover:text-foreground"
          >
            Unlink my Telegram
          </button>
        )}
      </div>
    </Part>
  )
}

function Team({ linked }: { linked: TelegramStatus['linked'] }) {
  const queryClient = useQueryClient()
  const unlink = useMutation({
    mutationFn: (userId: string) => unlinkTelegram(userId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: telegramQuery.queryKey }),
  })
  return (
    <Part
      title={`Linked teammates · ${linked.length}`}
      action={
        <Link to="/routines" className="text-xs font-medium text-primary hover:underline">
          Summaries and reports
        </Link>
      }
    >
      {linked.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">Nobody yet. Each teammate links from this page.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-[10px] border">
          {linked.map((l) => (
            <li key={l.userId} className="flex items-center gap-3 px-3.5 py-2.5">
              <ContactAvatar name={l.name} size="sm" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-foreground">{l.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {l.telegramName ? `${l.telegramName} · ` : ''}linked {ago(l.linkedAt)}
                </span>
              </span>
              <Button variant="ghost" size="sm" disabled={unlink.isPending} onClick={() => unlink.mutate(l.userId)}>
                Unlink
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}

function TheBot({ username }: { username: string }) {
  const queryClient = useQueryClient()
  const disconnect = useMutation({
    mutationFn: disconnectTelegram,
    onSuccess: () => {
      toast.success(`Disconnected @${username}`)
      void queryClient.invalidateQueries({ queryKey: telegramQuery.queryKey })
    },
  })
  return (
    <Part title="Bot">
      <div className="flex flex-col gap-3 rounded-[10px] border p-3.5">
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">@{username}</span>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={disconnect.isPending} className="text-destructive">
                <Unplug data-icon="inline-start" />
                Disconnect
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Disconnect @{username}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Alerts and summaries stop, and everyone is unlinked. Chats and orders stay. You can connect a bot
                  again any time.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => disconnect.mutate()}
                >
                  Disconnect
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        <SecretValue secret={{ name: 'telegram.token' }} label="bot token" />
      </div>
    </Part>
  )
}
