import { connectTelegramBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { BellRing, CheckCircle2, ExternalLink, MessageCircleQuestion, Send, Sun, Unplug } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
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
import { ContentSection, SettingsBox } from '../components/content-section'

const WHAT_IT_DOES = [
  {
    icon: MessageCircleQuestion,
    text: 'Ask about chats, orders, sales and stock, or tell it what to change. It asks before changing anything.',
  },
  {
    icon: BellRing,
    text: 'Alerts as they happen: new orders (with a Confirm button), AI handovers, goals that need you.',
  },
  { icon: Sun, text: 'A short morning summary: yesterday’s chats and sales, and what needs you today.' },
]

/** The team's private line to the operations agent on Telegram. */
export function SettingsTelegram() {
  const { data, isPending } = useQuery(telegramQuery)
  const canManage = useAbility().can('update', 'Workspace')

  return (
    <ContentSection
      title="Telegram"
      desc="Ask about your shop and get alerts in Telegram. A private bot for your team, not for customers."
    >
      <div className="grid gap-2.5 md:grid-cols-3">
        {WHAT_IT_DOES.map(({ icon: Icon, text }) => (
          <div key={text} className="flex gap-2.5 rounded-[10px] bg-sidebar px-3.5 py-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="text-pretty text-muted-foreground">{text}</span>
          </div>
        ))}
      </div>
      {isPending && <Skeleton className="h-40 rounded-xl" />}
      {data &&
        !data.bot &&
        (canManage ? (
          <ConnectBot />
        ) : (
          <p className="text-muted-foreground">Ask an admin to connect the shop’s Telegram bot.</p>
        ))}
      {data?.bot && (
        <>
          <YourLink username={data.bot.username} linked={data.me.linked} telegramName={data.me.telegramName} />
          {canManage && <BotSettings username={data.bot.username} linked={data.linked} />}
        </>
      )}
    </ContentSection>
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
    <SettingsBox className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">Connect your shop’s bot</span>
        <span className="text-muted-foreground">Takes a minute, free, and nothing to install.</span>
      </div>
      <ol className="flex list-decimal flex-col gap-1.5 ps-5 text-[13px] marker:text-muted-foreground">
        <li>
          In Telegram, open{' '}
          <a
            href="https://t.me/BotFather"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary hover:underline"
          >
            @BotFather
          </a>{' '}
          and send <code className="rounded bg-muted px-1 font-mono text-xs">/newbot</code>.
        </li>
        <li>Give it a name (e.g. “Kathmandu Kurta Assistant”) and a username ending in “bot”.</li>
        <li>Copy the token BotFather sends and paste it here.</li>
      </ol>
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
          <form.SubmitButton className="self-start">Connect bot</form.SubmitButton>
        </form>
      </form.AppForm>
    </SettingsBox>
  )
}

/** Each teammate links their own Telegram, so the bot knows who is asking and what they may change. */
function YourLink({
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
    <SettingsBox className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-[#229ED9] text-white">
          <Send className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium text-foreground">Your Telegram</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {linked ? (
              `Linked${telegramName ? ` as ${telegramName}` : ''} · chat with @${username}`
            ) : link ? (
              <>
                <Spinner className="size-3" />
                Press Start in Telegram to finish…
              </>
            ) : (
              `Not linked to @${username} yet`
            )}
          </span>
        </span>
        {linked ? (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
              Send a test
            </Button>
            <Button variant="ghost" size="sm" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
              Unlink
            </Button>
          </div>
        ) : link ? (
          <Button asChild size="sm">
            <a href={link.url} target="_blank" rel="noreferrer">
              <ExternalLink data-icon="inline-start" />
              Open Telegram
            </a>
          </Button>
        ) : (
          <Button size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
            Link my Telegram
          </Button>
        )}
      </div>
      {!linked && link && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground md:ps-12">
          Or send
          <button
            type="button"
            title="Copy"
            onClick={() =>
              void navigator.clipboard.writeText(`/start ${link.code}`).then(() => toast.success('Copied'))
            }
            className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground hover:bg-accent"
          >
            /start {link.code}
          </button>
          to @{username} · works for {link.minutes} minutes
        </p>
      )}
    </SettingsBox>
  )
}

function BotSettings({
  username,
  linked,
}: {
  username: string
  linked: { userId: string; name: string; telegramName: string | null; linkedAt: string }[]
}) {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: telegramQuery.queryKey })
  const disconnect = useMutation({ mutationFn: disconnectTelegram, onSuccess: refresh })
  const unlink = useMutation({ mutationFn: (userId: string) => unlinkTelegram(userId), onSuccess: refresh })

  return (
    <SettingsBox className="flex flex-col divide-y">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium text-foreground">Daily summary and reports</span>
          <span className="text-xs text-muted-foreground">
            Routines that report to Telegram reach linked owners and admins.
          </span>
        </span>
        <Button variant="outline" size="sm" asChild>
          <Link to="/autopilot">Routines</Link>
        </Button>
      </div>
      <div className="flex flex-col gap-2 px-4 py-3">
        <span className="flex items-center gap-2 font-medium text-foreground">
          Linked teammates <Badge variant="muted">{linked.length}</Badge>
        </span>
        {linked.length === 0 && (
          <span className="text-muted-foreground">Nobody yet. Each teammate links from this page.</span>
        )}
        {linked.map((l) => (
          <div key={l.userId} className="flex items-center gap-3">
            <ContactAvatar name={l.name} size="sm" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-1.5 text-foreground">
                {l.name} <CheckCircle2 className="size-3.5 text-success" />
              </span>
              <span className="text-xs text-muted-foreground">
                {l.telegramName ? `${l.telegramName} · ` : ''}linked{' '}
                {formatDistanceToNowStrict(new Date(l.linkedAt), { addSuffix: true })}
              </span>
            </span>
            <Button variant="ghost" size="sm" disabled={unlink.isPending} onClick={() => unlink.mutate(l.userId)}>
              Unlink
            </Button>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium text-foreground">@{username}</span>
            <span className="text-xs text-muted-foreground">Your team’s bot</span>
          </span>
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
    </SettingsBox>
  )
}
