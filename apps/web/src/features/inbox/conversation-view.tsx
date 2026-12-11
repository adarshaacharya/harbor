import type {
  AdReferral,
  ConversationListItem,
  MessageItem,
  ReturnSummary,
  SendMessageBody,
  TeamMember,
  UpdateConversationBody,
} from '@harbor/shared'
import { type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { format, isToday, isYesterday } from 'date-fns'
import {
  ArrowLeft,
  BookmarkCheck,
  Bot,
  Check,
  ChevronDown,
  Clock,
  FlaskConical,
  Info,
  Lock,
  Mail,
  MoreHorizontal,
  NotebookPen,
  PanelRight,
  Plus,
  RotateCcw,
  Target,
  UserRound,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AiTag } from '@/components/ai-tag'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAiReplying } from '@/context/ai-replying'
import { useAgents } from '@/features/agents/use-agents'
import { ArtifactCardView } from '@/features/artifacts/card'
import { SendArtifactDialog } from '@/features/artifacts/send-dialog'
import { useAbility } from '@/hooks/use-ability'
import { useCurrentUser } from '@/hooks/use-current-user'
import {
  conversationQuery,
  markConversationRead,
  markReturnReceived,
  messagesQuery,
  returnsQuery,
  sendMessage,
  setConversationHandler,
  setNoteForAi,
  summarizeConversation,
  translateMessage,
  uniqueById,
  updateConversation,
  usersQuery,
} from '@/lib/api'
import { addMessage, patchChat, refreshChats, refreshMessages, replaceMessage } from '@/lib/live-cache'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import { GiveGoalDialog } from '../goals/give-goal-dialog'
import { CustomerOrders } from '../orders/customer-orders'
import { TemplatePicker } from '../templates/template-picker'
import { AiWritingBubble } from './ai-writing'
import { MessageAttachments } from './attachments'
import { ContactAvatar, channelMeta, contactLabel } from './channel'
import { ChatBars } from './chat-bars'
import { Composer } from './composer'
import { CorrectDialog } from './correct-dialog'
import { CustomerPanel } from './customer-panel'
import { ExplainSheet } from './explain-sheet'
import { KeepAsTestDialog } from './keep-as-test'
import { PastChats } from './past-chats'
import { AgentAvatar, AssigneePicker, HandledByPicker, LabelChip, LabelPicker, useLabelColors } from './pickers'
import { ReviewBanner } from './review-banner'

const senderLabel = { contact: 'Customer', user: 'You', ai: 'AI', system: 'System' } as const
const GROUP_GAP_MS = 5 * 60_000

/** How close to the top of a chat its older messages start loading. */
const LOAD_OLDER_PX = 400

function dayLabel(date: Date) {
  if (isToday(date)) return 'Today'
  if (isYesterday(date)) return 'Yesterday'
  return format(date, 'EEEE, d MMM')
}

/** The day a message starts, when it's the first of its day; it heads the message rather than standing alone, so
 * older messages loaded above keep the view still. */
function startsDay(messages: MessageItem[], index: number) {
  const current = messages[index]
  if (!current) return undefined
  const day = dayLabel(new Date(current.createdAt))
  const previous = messages[index - 1]
  return previous && dayLabel(new Date(previous.createdAt)) === day ? undefined : day
}

const runKey = (m: MessageItem) => `${m.senderType}:${m.isPrivate}:${m.sender?.id ?? ''}`

/** Consecutive messages from the same sender within a few minutes read as one block; only the last shows its time. */
function endsRun(messages: MessageItem[], index: number) {
  const current = messages[index]
  const next = messages[index + 1]
  if (!current || !next) return true
  return (
    startsDay(messages, index + 1) !== undefined ||
    runKey(next) !== runKey(current) ||
    new Date(next.createdAt).getTime() - new Date(current.createdAt).getTime() > GROUP_GAP_MS
  )
}

/** What a change to a chat looks like in the lists, shown before the server confirms it. */
function patchFor(body: UpdateConversationBody, team: TeamMember[] | undefined): Partial<ConversationListItem> {
  const patch: Partial<ConversationListItem> = {}
  if (body.status) patch.status = body.status
  if (body.labels) patch.labels = body.labels
  if (body.snoozeUntil !== undefined) patch.snoozedUntil = body.snoozeUntil
  if (body.resumeAi) patch.aiPausedUntil = null
  if (body.assigneeUserId !== undefined) {
    const member = team?.find((u) => u.id === body.assigneeUserId)
    patch.assignee = member ? { id: member.id, name: member.name } : null
  }
  return patch
}

/** Shared conversation mutations: changes show at once and are put back if the server refuses them. */
function useConversationActions(conversationId: string) {
  const queryClient = useQueryClient()
  const refresh = () => refreshChats(queryClient, [conversationId])
  const update = useMutation({
    mutationFn: (body: UpdateConversationBody) => updateConversation(conversationId, body),
    onMutate: (body) => patchChat(queryClient, conversationId, patchFor(body, queryClient.getQueryData(['users']))),
    onError: (err, _body, undo) => {
      undo?.()
      toast.error(err.message)
    },
    onSettled: refresh,
  })
  const summarize = useMutation({
    mutationFn: () => summarizeConversation(conversationId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] }),
    onError: (err) => toast.error(err.message),
  })
  const handOff = useMutation({
    mutationFn: (body: Parameters<typeof setConversationHandler>[1]) => setConversationHandler(conversationId, body),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  })
  return { update, handOff, summarize }
}

/** What a chat shows first, for its route loader. */
export const preloadChat = (queryClient: QueryClient, conversationId: string) =>
  prefetch(queryClient, messagesQuery(conversationId), conversationQuery(conversationId))

export function ConversationView() {
  const { conversationId } = useParams({ from: '/_authenticated/inbox/$conversationId' })
  const queryClient = useQueryClient()
  const ability = useAbility()
  const chat = useInfiniteQuery(messagesQuery(conversationId))
  // Pages come newest first; the thread reads oldest to newest.
  const messages = uniqueById(chat.data?.pages.toReversed().flatMap((p) => p.items) ?? [])
  // Scrolled near the top: the page of older messages above.
  const loadOlder = (e: React.UIEvent<HTMLDivElement>) => {
    if (e.currentTarget.scrollTop < LOAD_OLDER_PX && chat.hasNextPage && !chat.isFetchingNextPage)
      void chat.fetchNextPage()
  }
  const { data: conversation } = useQuery(conversationQuery(conversationId))
  const [showDetails, setShowDetails] = useState(true)
  const [pickingTemplate, setPickingTemplate] = useState(false)
  const [explaining, setExplaining] = useState<string | null>(null)
  const [correcting, setCorrecting] = useState<string | null>(null)
  const canCorrect = ability.can('update', 'Workspace')
  const [givingGoal, setGivingGoal] = useState(false)
  const [keepingAsTest, setKeepingAsTest] = useState(false)
  const { update, handOff, summarize } = useConversationActions(conversationId)
  const { nameOf } = useAgents()

  // Opening a conversation (and every new message while it is open) marks it read.
  const latest = messages.at(-1)?.id
  useEffect(() => {
    if (!latest) return
    markConversationRead(conversationId)
      .then(() => refreshChats(queryClient, [conversationId]))
      .catch(() => {})
  }, [conversationId, latest, queryClient])

  // The message shows in the thread at once as "Sending…", takes its real id when the server has it, and goes
  // away again (its text back in the box) if the server refuses it.
  const me = useCurrentUser()
  const send = useMutation({
    mutationFn: (input: SendMessageBody) => sendMessage(conversationId, input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['messages', conversationId] })
      const id = `pending-${crypto.randomUUID()}`
      addMessage(queryClient, conversationId, {
        id,
        direction: 'outbound',
        senderType: 'user',
        sender: me ? { id: me.id, name: me.name } : null,
        agentKey: null,
        content: input.text ?? '',
        attachments: [],
        template: null,
        subject: null,
        explainable: false,
        translation: null,
        artifact: null,
        status: 'pending',
        isPrivate: Boolean(input.private),
        forAi: Boolean(input.forAi),
        mentions: input.mentions ?? [],
        createdAt: new Date().toISOString(),
      })
      return id
    },
    onSuccess: ({ id }, _input, pendingId) => {
      replaceMessage(queryClient, conversationId, pendingId, id)
      void refreshMessages(queryClient, conversationId, [id])
      void refreshChats(queryClient, [conversationId])
    },
    onError: (_err, _input, pendingId) => {
      if (pendingId) replaceMessage(queryClient, conversationId, pendingId)
    },
  })

  const noteForAi = useMutation({
    mutationFn: ({ id, forAi }: { id: string; forAi: boolean }) => setNoteForAi(conversationId, id, forAi),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] }),
  })

  const name = conversation ? contactLabel(conversation.contact) : 'Conversation'
  const aiOn = conversation?.aiEnabled ?? false
  // The agent that has the chat: one of the shop's customer agents, or the sales agent.
  const agentName = nameOf(conversation?.agentKey ?? 'sales')
  const resolved = conversation?.status === 'resolved'
  const canUpdate = ability.can('update', 'Conversation')
  // Tests train the shop's AI: owners and admins.
  const canTrain = ability.can('update', 'Workspace')
  const canNote = ability.can('create', 'Message')
  const whatsapp = conversation?.channel === 'whatsapp'
  const [sendingCard, setSendingCard] = useState(false)
  const windowClosed = Boolean(conversation?.windowExpiresAt && new Date(conversation.windowExpiresAt) < new Date())

  return (
    <div className="flex min-w-0 flex-1">
      <section aria-label={`Conversation with ${name}`} className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <Button asChild size="icon-sm" variant="ghost" className="-ms-1 md:hidden">
            <Link to="/inbox" search={true} aria-label="Back to inbox">
              <ArrowLeft className="rtl:rotate-180" />
            </Link>
          </Button>
          {conversation && <ContactAvatar name={name} size="sm" />}
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-semibold">{name}</span>
            {conversation && (
              <span className="hidden truncate text-xs text-muted-foreground lg:inline">
                {channelMeta[conversation.channel].label}
                {conversation.contact.phone && ` · ${conversation.contact.phone}`}
              </span>
            )}
          </div>

          {conversation && (
            <div className="ms-auto flex items-center gap-1.5">
              {canUpdate && (
                <HandledByPicker
                  aiEnabled={aiOn}
                  assigneeId={conversation.assignee?.id ?? null}
                  onChange={(next) => handOff.mutate(next)}
                >
                  <Button size="sm" variant="ghost" className="gap-1.5 px-2" disabled={handOff.isPending}>
                    {aiOn ? (
                      <AgentAvatar name={agentName} />
                    ) : conversation.assignee ? (
                      <ContactAvatar name={conversation.assignee.name} size="sm" className="[&>span]:size-5" />
                    ) : (
                      <span className="flex size-5 items-center justify-center rounded-full border border-dashed">
                        <UserRound className="size-3 text-muted-foreground" />
                      </span>
                    )}
                    <span className="hidden max-w-40 truncate sm:inline">
                      {aiOn ? agentName : (conversation.assignee?.name ?? 'Handed over')}
                      {aiOn && conversation.assignee && (
                        <span className="text-muted-foreground"> · backup {conversation.assignee.name}</span>
                      )}
                    </span>
                    <ChevronDown className="size-3 text-muted-foreground" />
                  </Button>
                </HandledByPicker>
              )}
              {canUpdate && (
                <Button
                  size="sm"
                  variant={resolved ? 'outline' : 'default'}
                  disabled={update.isPending}
                  onClick={() => update.mutate({ status: resolved ? 'open' : 'resolved' })}
                  title={resolved ? 'Reopen' : 'Resolve'}
                  // Phones: an icon, so the customer's name has room.
                  className="max-md:size-8 max-md:px-0"
                >
                  {resolved ? <RotateCcw /> : <Check />}
                  <span className="max-md:sr-only">{resolved ? 'Reopen' : 'Resolve'}</span>
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label="More actions">
                    {summarize.isPending ? <Spinner /> : <MoreHorizontal />}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={summarize.isPending} onClick={() => summarize.mutate()}>
                    <NotebookPen />
                    Summarise for the team
                  </DropdownMenuItem>
                  {canUpdate && !resolved && (
                    <DropdownMenuItem onClick={() => setGivingGoal(true)}>
                      <Target />
                      Give the AI a goal
                    </DropdownMenuItem>
                  )}
                  {canUpdate && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <Clock />
                        Snooze
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {snoozeChoices().map((c) => (
                          <DropdownMenuItem
                            key={c.label}
                            onClick={() => update.mutate({ snoozeUntil: c.at.toISOString() })}
                          >
                            {c.label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  {canTrain && (
                    <DropdownMenuItem onClick={() => setKeepingAsTest(true)}>
                      <FlaskConical />
                      Keep as test
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="hidden xl:inline-flex"
                    aria-label={showDetails ? 'Hide details' : 'Show details'}
                    aria-pressed={showDetails}
                    onClick={() => setShowDetails((v) => !v)}
                  >
                    <PanelRight />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{showDetails ? 'Hide details' : 'Show details'}</TooltipContent>
              </Tooltip>
              <Sheet>
                <SheetTrigger asChild>
                  <Button size="icon-sm" variant="ghost" className="xl:hidden" aria-label="Details">
                    <Info />
                  </Button>
                </SheetTrigger>
                <SheetContent className="gap-0 overflow-y-auto p-0">
                  <SheetHeader className="border-b">
                    <SheetTitle className="text-sm">Details</SheetTitle>
                    <SheetDescription className="sr-only">
                      Conversation, customer and orders for {name}.
                    </SheetDescription>
                  </SheetHeader>
                  <DetailsPanel conversation={conversation} />
                </SheetContent>
              </Sheet>
            </div>
          )}
        </header>
        {conversation?.review && <ReviewBanner conversationId={conversationId} canUpdate={canUpdate} />}

        {resolved && (
          <div className="flex shrink-0 items-center justify-center gap-1.5 border-b bg-success/8 px-4 py-1.5 text-xs text-success">
            <Check className="size-3.5" />
            Resolved. A new message from the customer reopens it and the AI picks it up.
          </div>
        )}

        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            {/* Over the chat, not in it: the scroller keeps the reader's place by the thread's first message. */}
            {chat.isFetchingNextPage && (
              <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center text-muted-foreground">
                <Spinner />
              </div>
            )}
            <MessageScrollerViewport onScroll={loadOlder}>
              <MessageScrollerContent className="mx-auto w-full max-w-3xl px-4 py-6">
                {messages.map((m, i) => {
                  const day = startsDay(messages, i)
                  return (
                    <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.senderType === 'user'}>
                      {day && (
                        <div className="mt-3 mb-11 flex items-center gap-3 text-xs text-faint-foreground">
                          <span className="h-px flex-1 bg-border" />
                          {day}
                          <span className="h-px flex-1 bg-border" />
                        </div>
                      )}
                      <MessageRow
                        message={m}
                        last={endsRun(messages, i)}
                        subject={newSubject(messages, i)}
                        onExplain={m.explainable ? () => setExplaining(m.id) : undefined}
                        onCorrect={
                          canCorrect && m.senderType === 'ai' && !m.isPrivate ? () => setCorrecting(m.id) : undefined
                        }
                        onForAi={
                          m.isPrivate && m.senderType === 'user' && canNote
                            ? (forAi) => noteForAi.mutate({ id: m.id, forAi })
                            : undefined
                        }
                      />
                    </MessageScrollerItem>
                  )
                })}
                <MessageScrollerItem messageId="ai-writing">
                  <AiWritingBubble conversationId={conversationId} name={agentName} />
                </MessageScrollerItem>
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>

        <ChatBars conversationId={conversationId} />
        <ExplainSheet messageId={explaining} onClose={() => setExplaining(null)} />
        <CorrectDialog conversationId={conversationId} messageId={correcting} onClose={() => setCorrecting(null)} />
        <GiveGoalDialog conversationId={conversationId} open={givingGoal} onOpenChange={setGivingGoal} />
        {keepingAsTest && (
          <KeepAsTestDialog conversationId={conversationId} open={keepingAsTest} onOpenChange={setKeepingAsTest} />
        )}
        {ability.can('create', 'Message') && (
          <Composer
            key={conversationId}
            conversationId={conversationId}
            contactName={conversation?.contact.name ?? null}
            aiOn={aiOn}
            error={send.error?.message}
            onSend={(text, options) => send.mutateAsync({ text, ...options })}
            windowClosed={windowClosed}
            channelLabel={conversation ? channelMeta[conversation.channel].label : undefined}
            onTemplate={whatsapp ? () => setPickingTemplate(true) : undefined}
            onArtifact={conversation?.channel === 'widget' ? () => setSendingCard(true) : undefined}
          />
        )}
        {conversation?.channel === 'widget' && (
          <SendArtifactDialog
            open={sendingCard}
            onOpenChange={setSendingCard}
            conversationId={conversationId}
            contactId={conversation.contact.id}
          />
        )}
        {whatsapp && (
          <TemplatePicker
            conversationId={conversationId}
            contactName={conversation?.contact.name ?? null}
            open={pickingTemplate}
            onOpenChange={setPickingTemplate}
          />
        )}
      </section>

      {conversation && showDetails && (
        <aside aria-label="Details" className="hidden w-80 shrink-0 overflow-y-auto border-s xl:block">
          <DetailsPanel conversation={conversation} />
        </aside>
      )}
    </div>
  )
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-8 grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The ad that started the chat (Delyt's and Yavendió's ad referral): its headline, linked to it when known. */
function AdLink({ ad }: { ad: AdReferral }) {
  const label =
    ad.sourceType === 'story'
      ? 'Story reply'
      : ad.sourceType === 'story_mention'
        ? 'Mentioned you in a story'
        : `${ad.sourceType === 'post' ? 'Post' : 'Ad'}${ad.headline ? `: ${ad.headline}` : ''}`
  return ad.sourceUrl ? (
    <a
      href={ad.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      title={ad.body}
      className="block truncate text-[13px] hover:underline"
    >
      {label}
    </a>
  ) : (
    <span className="block truncate text-[13px]" title={ad.body}>
      {label}
    </span>
  )
}

/** Hours before the free reply window closes when it's worth warning about. */
const WINDOW_WARN_HOURS = 2

/**
 * WhatsApp, Instagram and Messenger allow free replies for 24 hours after the customer's last message (Delyt's
 * window countdown): time left, amber near the end, and templates only once it's closed.
 */
function ReplyWindow({ endsAt }: { endsAt: string }) {
  const left = new Date(endsAt).getTime() - Date.now()
  if (left <= 0) return <span className="text-[13px] text-muted-foreground">Closed · templates only</span>
  const hours = Math.floor(left / 3_600_000)
  const minutes = Math.floor((left % 3_600_000) / 60_000)
  return (
    <span
      className={cn(
        'text-[13px] tabular-nums',
        hours < WINDOW_WARN_HOURS ? 'text-warning-foreground' : 'text-foreground',
      )}
      title={format(new Date(endsAt), 'd MMM, h:mm a')}
    >
      {hours ? `${hours}h ${minutes}m left` : `${minutes}m left`}
    </span>
  )
}

const statusText = { open: 'Open', pending: 'Waiting on team', resolved: 'Resolved' } as const
const deliveryText: Partial<Record<MessageItem['status'], string>> = {
  pending: 'Sending…',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Not sent',
}

const RETURN_STATE: Record<ReturnSummary['state'], string> = {
  asked: 'Waiting for you',
  accepted: 'Waiting for the item',
  declined: 'Declined',
  received: 'Back with you',
  closed: 'Done',
}

/** This chat's returns, run by the Sales agent. The team only says when the item is back. */
function ReturnsSection({ conversationId, canUpdate }: { conversationId: string; canUpdate: boolean }) {
  const queryClient = useQueryClient()
  const { data = [] } = useQuery(returnsQuery(conversationId))
  const received = useMutation({
    mutationFn: markReturnReceived,
    onSuccess: () => {
      toast.success('Marked as back')
      void queryClient.invalidateQueries({ queryKey: ['returns', conversationId] })
      void queryClient.invalidateQueries({ queryKey: ['approvals'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data.length) return null
  return (
    <section className="flex flex-col gap-2 p-4" aria-label="Returns">
      <h3 className="text-[13px] font-semibold">Returns</h3>
      {data.map((r) => (
        <div key={r.id} className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-[13px]">
          <span>{r.what}</span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {RETURN_STATE[r.state]}
            {r.decidedByAgent && r.state !== 'asked' && <span>· accepted by the agent</span>}
          </span>
          {canUpdate && r.state === 'accepted' && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={received.isPending}
              onClick={() => received.mutate(r.id)}
            >
              Got it back
            </Button>
          )}
        </div>
      ))}
    </section>
  )
}

function DetailsPanel({ conversation }: { conversation: ConversationListItem }) {
  const ability = useAbility()
  const colorFor = useLabelColors()
  const { nameOf } = useAgents()
  const { update } = useConversationActions(conversation.id)
  const writing = useAiReplying(conversation.id)
  const setLabels = (labels: string[]) => update.mutate({ labels })
  const canUpdate = ability.can('update', 'Conversation')

  return (
    <div className="flex flex-col divide-y">
      <section className="flex flex-col gap-1 p-4" aria-label="Conversation">
        <h3 className="mb-1 text-[13px] font-semibold">Conversation</h3>
        <DetailRow label="Status">
          <span className="flex items-center gap-1.5 text-[13px]">
            <span
              className={cn(
                'size-2 rounded-full',
                conversation.status === 'resolved'
                  ? 'bg-success'
                  : conversation.status === 'pending'
                    ? 'bg-warning'
                    : 'bg-faint-foreground',
              )}
            />
            {statusText[conversation.status]}
            <span className="text-faint-foreground">
              ·{' '}
              {conversation.aiEnabled && conversation.aiPausedUntil ? (
                `${nameOf(conversation.agentKey ?? 'sales')} back at ${format(new Date(conversation.aiPausedUntil), 'HH:mm')}`
              ) : conversation.aiEnabled && writing ? (
                <span className="shimmer">{nameOf(conversation.agentKey ?? 'sales')} is writing…</span>
              ) : conversation.aiEnabled ? (
                `${nameOf(conversation.agentKey ?? 'sales')} replying`
              ) : conversation.assignee ? (
                `${conversation.assignee.name} has it`
              ) : (
                'Handed over'
              )}
            </span>
            {/* A teammate's reply paused the AI here; it can come back sooner. */}
            {conversation.aiEnabled && conversation.aiPausedUntil && canUpdate && (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => update.mutate({ resumeAi: true })}
                className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
              >
                Resume now
              </button>
            )}
          </span>
        </DetailRow>
        {conversation.snoozedUntil && (
          <DetailRow label="Snoozed">
            <span className="flex items-center gap-1.5 text-[13px]">
              Until {format(new Date(conversation.snoozedUntil), 'EEE d MMM, HH:mm')}
              {canUpdate && (
                <button
                  type="button"
                  disabled={update.isPending}
                  onClick={() => update.mutate({ snoozeUntil: null })}
                  className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
                >
                  Bring back
                </button>
              )}
            </span>
          </DetailRow>
        )}
        {conversation.adReferral && (
          <DetailRow label="Came from">
            <AdLink ad={conversation.adReferral} />
          </DetailRow>
        )}
        {conversation.windowExpiresAt && (
          <DetailRow label="Reply window">
            <ReplyWindow endsAt={conversation.windowExpiresAt} />
          </DetailRow>
        )}
        {/* While the sales agent handles a chat, the backup is who gets it if the AI hands over. */}
        {conversation.aiEnabled && (
          <DetailRow label="Backup">
            {ability.can('assign', 'Conversation') ? (
              <AssigneePicker
                align="start"
                noneLabel="Whoever is free"
                value={conversation.assignee?.id ?? null}
                onChange={(assigneeUserId) => update.mutate({ assigneeUserId })}
              >
                <button
                  type="button"
                  className="-ms-1.5 flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-[13px] hover:bg-accent"
                >
                  {conversation.assignee ? (
                    <>
                      <ContactAvatar name={conversation.assignee.name} size="sm" className="[&>span]:size-5" />
                      <span className="truncate">{conversation.assignee.name}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Whoever is free</span>
                  )}
                  <ChevronDown className="size-3 text-muted-foreground" />
                </button>
              </AssigneePicker>
            ) : (
              <span className="text-[13px]">{conversation.assignee?.name ?? 'Whoever is free'}</span>
            )}
          </DetailRow>
        )}
        <DetailRow label="Labels">
          <div className="flex flex-wrap items-center gap-1 py-1">
            {conversation.labels.map((l) => (
              <LabelChip
                key={l}
                name={l}
                color={colorFor(l)}
                onRemove={canUpdate ? () => setLabels(conversation.labels.filter((x) => x !== l)) : undefined}
              />
            ))}
            {canUpdate && (
              <LabelPicker value={conversation.labels} onChange={setLabels}>
                <button
                  type="button"
                  aria-label="Add label"
                  className="inline-flex h-5 items-center gap-0.5 rounded-full border border-dashed px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-3" />
                  {conversation.labels.length === 0 && 'Add'}
                </button>
              </LabelPicker>
            )}
          </div>
        </DetailRow>
      </section>
      <ReturnsSection conversationId={conversation.id} canUpdate={canUpdate} />
      <CustomerPanel contactId={conversation.contact.id} conversationId={conversation.id} />
      <CustomerOrders contactId={conversation.contact.id} conversationId={conversation.id} />
      <PastChats contactId={conversation.contact.id} exceptId={conversation.id} />
    </div>
  )
}

/** Highlights "@Name" for teammates mentioned in a note. */
function NoteText({ content, mentions }: { content: string; mentions: string[] }) {
  const { data: users = [] } = useQuery(usersQuery)
  const names = users.filter((u) => mentions.includes(u.id)).map((u) => `@${u.name}`)
  if (names.length === 0) return <>{content}</>
  const pattern = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g')
  return (
    <>
      {content.split(pattern).map((part, i) =>
        names.includes(part) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: split parts have no stable id
          <span key={i} className="rounded bg-warning/20 px-0.5 font-medium">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  )
}

const baseSubject = (subject: string | null) => subject?.replace(/^(re|fwd?):\s*/gi, '').trim() ?? ''

/** An email's subject, shown when it starts a new topic rather than on every reply. */
function newSubject(list: MessageItem[], i: number) {
  const m = list[i]
  if (!m?.subject || m.direction !== 'inbound') return undefined
  const previous = list.slice(0, i).findLast((x) => x.subject)
  return previous && baseSubject(previous.subject) === baseSubject(m.subject) ? undefined : m.subject
}

/**
 * A customer's message in English for a teammate who doesn't read their language: asked for by hand (it's an AI
 * call), then kept on the message and shown under it for everyone.
 */
function Translation({ message: m }: { message: MessageItem }) {
  const queryClient = useQueryClient()
  const translate = useMutation({
    mutationFn: () => translateMessage(m.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['messages'] }),
    onError: (err) => toast.error(err.message),
  })
  const text = m.translation ?? translate.data?.text
  if (text) {
    return (
      <p className="max-w-[85%] px-1 text-xs text-muted-foreground sm:max-w-[75%]">
        <span className="font-medium">English:</span> {text}
      </p>
    )
  }
  return (
    <button
      type="button"
      onClick={() => translate.mutate()}
      disabled={translate.isPending}
      className="px-1 text-[11px] text-faint-foreground opacity-0 transition-opacity group-hover/msg:opacity-100 hover:text-foreground focus-visible:opacity-100"
    >
      {translate.isPending ? 'Translating…' : 'Translate'}
    </button>
  )
}

function MessageRow({
  message: m,
  last,
  subject,
  onExplain,
  onCorrect,
  onForAi,
}: {
  message: MessageItem
  last: boolean
  subject?: string
  onExplain?: () => void
  /** An AI reply: a teammate writes what it should have said. */
  onCorrect?: () => void
  /** A teammate's note: the AI follows it, or stops. */
  onForAi?: (forAi: boolean) => void
}) {
  const { nameOf } = useAgents()
  if (m.senderType === 'system') return <SystemLine message={m} />

  if (m.isPrivate) {
    return (
      <div className={cn('group/msg flex flex-col items-end gap-1', last ? 'mb-3' : 'mb-0.5')}>
        <MessageAttachments attachments={m.attachments} align="end" />
        {m.content && (
          <div className="flex w-full items-center justify-end gap-1.5">
            {onForAi ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={m.forAi}
                    aria-label={m.forAi ? 'Stop the AI following this note' : 'Let the AI follow this note'}
                    onClick={() => onForAi(!m.forAi)}
                    className={cn(
                      'flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] transition-[color,opacity]',
                      m.forAi
                        ? 'bg-warning/12 text-warning hover:bg-warning/20'
                        : 'text-muted-foreground opacity-0 group-hover/msg:opacity-100 hover:text-foreground focus-visible:opacity-100',
                    )}
                  >
                    <Bot className="size-3.5" />
                    {m.forAi && 'AI follows'}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {m.forAi ? 'The AI follows this note. Click to stop.' : 'Let the AI follow this note'}
                </TooltipContent>
              </Tooltip>
            ) : (
              m.forAi && (
                <span className="flex h-6 shrink-0 items-center gap-1 rounded-full bg-warning/12 px-2 text-[11px] text-warning">
                  <Bot className="size-3.5" />
                  AI follows
                </span>
              )
            )}
            <div
              dir="auto"
              className="max-w-[85%] rounded-2xl rounded-br-md bg-warning/12 px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap ring-1 ring-warning/25 ring-inset sm:max-w-[75%]"
            >
              <NoteText content={m.content} mentions={m.mentions} />
            </div>
          </div>
        )}
        {last && (
          <span className="mt-1 flex items-center gap-1 px-1 text-[11px] text-faint-foreground">
            <Lock className="size-3 text-warning" />
            Note · {m.senderType === 'ai' ? (m.agentKey ? nameOf(m.agentKey) : 'AI') : (m.sender?.name ?? 'Teammate')} ·{' '}
            {format(new Date(m.createdAt), 'h:mm a')}
          </span>
        )}
      </div>
    )
  }

  const inbound = m.direction === 'inbound'
  const failed = m.status === 'failed'
  // A teammate message with nobody behind it is the shop's out-of-hours auto-reply.
  const who =
    m.senderType === 'user'
      ? (m.sender?.name ?? (inbound ? senderLabel.user : 'Auto-reply'))
      : m.senderType === 'ai' && m.agentKey
        ? nameOf(m.agentKey)
        : senderLabel[m.senderType]
  return (
    <div
      className={cn('group/msg flex flex-col gap-1', inbound ? 'items-start' : 'items-end', last ? 'mb-3' : 'mb-0.5')}
    >
      {subject && (
        <span className="flex max-w-[85%] items-center gap-1.5 px-1 text-xs text-muted-foreground sm:max-w-[75%]">
          <Mail className="size-3 shrink-0" />
          <span className="truncate font-medium text-foreground">{subject}</span>
        </span>
      )}
      <div className={cn('contents', failed && '[&>*]:opacity-60')}>
        <MessageAttachments attachments={m.attachments} align={inbound ? 'start' : 'end'} />
        {m.content && (
          <div
            dir="auto"
            className={cn(
              'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap sm:max-w-[75%]',
              inbound && 'bg-muted text-foreground',
              m.senderType === 'ai' && 'bg-sidebar text-foreground ring-1 ring-border ring-inset',
              m.senderType === 'user' && 'bg-primary text-primary-foreground',
              last && (inbound ? 'rounded-bl-md' : 'rounded-br-md'),
            )}
          >
            {m.content}
          </div>
        )}
        {/* An artifact card the customer taps through, as they see it now (the team only watches it). */}
        {m.artifact && (
          <div className="w-full max-w-[340px]">
            <ArtifactCardView card={m.artifact} />
          </div>
        )}
      </div>
      {inbound && m.content.trim() && <Translation message={m} />}
      {!last && (onExplain || onCorrect) && (
        <span className="flex gap-2 px-1 text-[11px] text-faint-foreground opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100">
          {onExplain && (
            <button type="button" onClick={onExplain} className="hover:text-foreground">
              Why?
            </button>
          )}
          {onCorrect && (
            <button type="button" onClick={onCorrect} className="hover:text-foreground">
              Correct
            </button>
          )}
        </span>
      )}
      {last && (
        <span className="mt-1 flex items-center gap-1 px-1 text-[11px] text-faint-foreground">
          {onExplain && (
            <button
              type="button"
              onClick={onExplain}
              className="me-1 font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Why?
            </button>
          )}
          {onCorrect && (
            <button
              type="button"
              onClick={onCorrect}
              className="me-1 font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Correct
            </button>
          )}
          {m.senderType === 'ai' && m.agentKey && (
            <AgentAvatar name={nameOf(m.agentKey)} className="size-4 text-[9px]" />
          )}
          {m.senderType === 'ai' && !m.agentKey && <AiTag />}
          {who} · {format(new Date(m.createdAt), 'h:mm a')}
          {m.template && <span>· Template</span>}
          {!inbound && m.status !== 'sent' && m.status !== 'received' && (
            <span className={cn(failed && 'font-medium text-destructive')}>· {deliveryText[m.status] ?? m.status}</span>
          )}
        </span>
      )}
    </div>
  )
}

/** Activity lines that read "Label: details", shown with a friendlier label. */
const SYSTEM_LABELS: Record<string, string> = { 'AI remembered': 'Saved to customer' }

/**
 * Something that happened in the chat (memory saved, chat assigned…): one quiet line. A list of details ("name …
 * · phone …") opens on click, so nothing is cut off.
 */
function SystemLine({ message: m }: { message: MessageItem }) {
  const [open, setOpen] = useState(false)
  const split = m.content.match(/^([^:]{2,40}):\s+(.+)$/s)
  const label = split ? (SYSTEM_LABELS[split[1] ?? ''] ?? split[1]) : null
  const items = split?.[2]?.split(' · ').filter(Boolean) ?? []
  const Icon = split?.[1] === 'AI remembered' ? BookmarkCheck : Info
  const time = format(new Date(m.createdAt), 'h:mm a')

  if (!label || items.length < 2) {
    return (
      <div className="my-2.5 flex justify-center px-6">
        <p className="flex max-w-[88%] items-start gap-1.5 text-center text-xs text-muted-foreground">
          <Icon className="mt-px size-3.5 shrink-0 text-faint-foreground" />
          <span className="text-pretty">
            {label && <span className="font-medium text-foreground/80">{label} </span>}
            {split ? split[2] : m.content}
            <span className="text-faint-foreground"> · {time}</span>
          </span>
        </p>
      </div>
    )
  }
  return (
    <div className="my-2.5 flex flex-col items-center gap-1.5 px-6">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent"
      >
        <Icon className="size-3.5 text-faint-foreground" />
        <span className="font-medium text-foreground/80">{label}</span>
        <span>· {items.length} details</span>
        <span className="text-faint-foreground">· {time}</span>
        <ChevronDown className={cn('size-3 text-faint-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="flex max-w-[88%] flex-wrap justify-center gap-1">
          {items.map((item) => (
            <li key={item} className="rounded-md border bg-background px-2 py-0.5 text-xs text-foreground">
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Snooze lengths: back in an hour, tomorrow morning, or later. */
function snoozeChoices(now = new Date()) {
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  tomorrow.setHours(9, 0, 0, 0)
  const days = (n: number) => new Date(now.getTime() + n * 86_400_000)
  return [
    { label: '1 hour', at: new Date(now.getTime() + 3_600_000) },
    { label: 'Tomorrow, 9:00', at: tomorrow },
    { label: '3 days', at: days(3) },
    { label: '1 week', at: days(7) },
    { label: '30 days', at: days(30) },
  ]
}
