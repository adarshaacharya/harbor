import { useChat } from '@ai-sdk/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from 'ai'
import { differenceInCalendarDays, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns'
import {
  ArrowUp,
  ChevronDown,
  Ellipsis,
  History,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Paperclip,
  Pin,
  PinOff,
  Square,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react'
import { type KeyboardEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Rich } from '@/components/rich-text'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Message, MessageContent } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { useAgents } from '@/features/agents/use-agents'
import { useMountEffect } from '@/hooks/use-mount-effect'
import {
  addToAssistantReply,
  assistantChatQuery,
  assistantChatsQuery,
  deleteAssistantChat,
  fetchAssistantChat,
  pinAssistantChat,
  stopAssistantChat,
  uploadAssistantFile,
} from '@/lib/api'
import { shortAgo } from '@/lib/short-ago'
import { cn } from '@/lib/utils'
import { ToolApprovals } from './approvals'
import { AgentSteps, agentTransport, isToolPart, messageText, toolName } from './chat-parts'
import { type ChatWork, useChatWork, useChatWorkFeed } from './chat-work'
import { type Attachment, FileChip, SharedFile, sentFiles, sharedFiles } from './files'
import { RunningJobs, useAssistantJobs } from './jobs'
import { MadeCards } from './made'
import { onOpenAssistant } from './open'
import { type PlanAnswer, PlanCards } from './plan'
import { QuestionCards } from './question'
import { SaveReport, savableStep } from './save-report'
import { Greeting, Suggestions } from './start'
import { TEAM_TOOL_PREFIX } from './team-card'
import { useAskPanel } from './use-ask-panel'

export const TOOL_LABEL: Record<string, string> = {
  'agent-shopJob': 'Background job',
  shopStats: 'Looked at sales and chats',
  findOrders: 'Looked up orders',
  findCustomers: 'Looked up customers',
  findChats: 'Looked through chats',
  stockLevels: 'Checked stock',
  checkListings: 'Checked product listings',
  recentPosts: 'Looked at recent posts',
  whoToMessage: 'Looked at who to message',
  updateWorkingMemory: 'Noted for next time',
  updateStock: 'Stock change',
  updatePrice: 'Price change',
  applyChanges: 'Changes to approve',
  planChanges: 'Changes to approve',
  orderAction: 'Order change',
  setAi: 'AI switch',
  messageCustomer: 'Message to a customer',
  listRoutines: 'Looked at routines',
  createRoutine: 'New routine',
  changeRoutine: 'Routine change',
  queryShopData: 'Looked through shop data',
  copyToSandbox: 'Copied shop data to work on',
  shareSandboxFile: 'Prepared a file',
  mastra_workspace_execute_command: 'Ran a script',
  savePostPhotos: 'Saved photos for posts',
  findConnections: 'Looked for a service to connect',
  findDeliveryArea: 'Looked up the delivery area',
  setupForCountry: 'Checked what shops here use',
  customerInsightsTool: 'Looked at customers',
  readPhoto: 'Read a photo',
  checkChanges: 'Checked the changes',
  checkPayout: 'Checked the payout',
  draftProduct: 'Drafted a product',
  returnReceived: 'Return received',
  applyPayout: 'Payout',
  createProduct: 'New product',
  addSkill: 'New skill',
  updateSkill: 'Skill change',
  removeSkill: 'Skill removed',
  restoreSkill: 'Earlier skill version',
  skillVersions: 'Looked at skill versions',
  createAgent: 'New agent',
  changeAgent: 'Agent change',
  createArtifact: 'New artifact',
  addKnowledge: 'New knowledge',
  updateKnowledge: 'Knowledge change',
  addPrebuilt: 'Added from Prebuilt',
  findSimilar: 'Looked for similar ones',
  describeAbilities: 'Looked at what I can do',
  openPage: 'Opened a page',
  bookDelivery: 'Courier booking',
  setTracking: 'Tracking change',
  setOrderTags: 'Order tags change',
  setPayBy: 'Pay-by day change',
  saveReport: 'Report to save',
  scheduleReport: 'Report schedule',
  deleteReport: 'Report to delete',
  updateShopPage: 'Shop page change',
  updateProductDetails: 'Product details change',
  schedulePost: 'Post to schedule',
  recentChanges: 'Looked at recent changes',
  undoChanges: 'Undo',
}

/** "Ran make_chart.py" rather than the whole command. */
function describeStep(name: string, input: Record<string, unknown>) {
  if (name !== 'mastra_workspace_execute_command') return undefined
  const command = String(input.command ?? '')
  const script = command.match(/python3?\s+([\w./-]+\.py)/)?.[1]
  if (script) return `Ran ${script.split('/').pop()}`
  if (/cat\s*>\s*[\w./-]+\.py/.test(command)) return 'Wrote a script'
  if (/^\s*(cat|head|ls)\b/.test(command)) return 'Looked at the files'
  return 'Ran a script'
}

/** Tools that change the shop; each pauses on an approval card before it runs (see ToolApprovals). */
const CHANGE_TOOLS = new Set([
  'planChanges',
  'updateStock',
  'updatePrice',
  'applyChanges',
  'orderAction',
  'setAi',
  'messageCustomer',
  'createRoutine',
  'changeRoutine',
  'returnReceived',
  'applyPayout',
  'createProduct',
  'addSkill',
  'updateSkill',
  'removeSkill',
  'restoreSkill',
  'createAgent',
  'changeAgent',
  'createArtifact',
  'addKnowledge',
  'updateKnowledge',
  'addPrebuilt',
  'bookDelivery',
  'setTracking',
  'setOrderTags',
  'setPayBy',
  'updateShopPage',
  'updateProductDetails',
  'schedulePost',
  'undoChanges',
  'saveReport',
  'scheduleReport',
  'deleteReport',
])

/**
 * The shop assistant in a side panel: questions about chats, orders, sales and stock, and confirmed changes, from
 * anywhere. Which chat is open lives in the URL (useAskPanel), so a reload comes back to it. Bigger opens the chat on
 * its own page (/assistant, assistant-page.tsx).
 */
export function AssistantSheet() {
  const panel = useAskPanel()
  const router = useRouter()
  // The message box outlives a chat switch, like a draft.
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  // Opened from elsewhere in the app (e.g. the routine dialog), with a draft to finish or an agent to talk to.
  useMountEffect(() =>
    onOpenAssistant((draft, agent) => {
      if (draft) setText(draft)
      panel.open(agent)
    }),
  )
  const { chatId } = panel
  const surface: Surface = {
    kind: 'panel',
    agent: panel.agent,
    show: panel.show,
    resize: (id) => void router.navigate({ to: '/assistant/$chatId', params: { chatId: id } }),
    close: panel.close,
  }
  return (
    <Sheet open={Boolean(chatId)} onOpenChange={(open) => !open && panel.close()}>
      <SheetContent showCloseButton={false} className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetTitle className="sr-only">Ask</SheetTitle>
        <SheetDescription className="sr-only">Ask about your shop, or tell it what to change.</SheetDescription>
        {/* Each chat mounts fresh with its own saved messages (and picks up a reply still being written). */}
        {chatId && (
          <SavedChat
            key={chatId}
            id={chatId}
            surface={surface}
            text={text}
            setText={setText}
            files={files}
            setFiles={setFiles}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

/**
 * Where a chat is shown: the side panel on any page, or the assistant's own page (/ask). The chat asks it to open
 * another chat, switch size, or close.
 */
export type Surface = {
  kind: 'panel' | 'page'
  /** The agent a new chat talks to. */
  agent: string
  /** Opens another saved chat, or a new one. */
  show: (id: string, agent?: string) => void
  /** To the other size: the page from the panel, the panel from the page. */
  resize: (chatId: string) => void
  /** The panel only. */
  close?: () => void
}

type Composer = {
  text: string
  setText: (text: string) => void
  files: Attachment[]
  setFiles: React.Dispatch<React.SetStateAction<Attachment[]>>
}

/** Loads a chat's saved messages (none yet for a new chat), then shows it. */
export function SavedChat({ id, surface, ...composer }: { id: string; surface: Surface } & Composer) {
  const saved = useQuery(assistantChatQuery(id))
  if (saved.isPending)
    return (
      <div className="flex flex-1 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
      </div>
    )
  return (
    <ChatView
      id={id}
      initial={saved.data?.messages ?? []}
      agent={saved.data?.agentKey ?? surface.agent}
      surface={surface}
      {...composer}
    />
  )
}

/** A message sent while a reply was being written. */
type Added = { id: string; text: string }

function ChatView({
  id,
  initial,
  agent,
  surface,
  text,
  setText,
  files,
  setFiles,
}: { id: string; initial: UIMessage[]; agent: string; surface: Surface } & Composer) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [uploading, setUploading] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const { agents, nameOf } = useAgents()
  const teamAgents = agents.filter((a) => a.kind === 'owner')
  // Leaving the chat (switch, close) only stops listening: the assistant finishes and saves the reply anyway.
  const { messages, setMessages, sendMessage, status, error, stop, addToolApprovalResponse } = useChat({
    id,
    messages: initial,
    // A reply the assistant is still writing is picked up from the start (the server answers 204 if none).
    resume: true,
    transport: agentTransport('/api/ai/assistant/stream', (chat) => `/api/ai/assistant/chats/${chat}/stream`),
    // After Approve or Decline on a card, the server resumes the paused run (Mastra's tool approval).
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      if (added.current.length) void showWithAdded()
      // An approved change may have touched orders, stock or chats on screen.
      const changed = message.parts.some(
        (p) => isToolPart(p) && CHANGE_TOOLS.has(toolName(p)) && p.state === 'output-available',
      )
      if (changed) void queryClient.invalidateQueries()
      void queryClient.invalidateQueries({ queryKey: assistantChatsQuery.queryKey })
      // The saved copy is now behind (a new chat's was empty): refresh it, so a remount or the side column shows this reply.
      void queryClient.invalidateQueries({ queryKey: assistantChatQuery(id).queryKey })
    },
  })
  // Messages sent while the reply was being written: shown below it until the saved chat puts them in place.
  const [addedShown, setAddedShown] = useState<Added[]>([])
  const added = useRef<Added[]>([])
  const newChat = (with_ = agent) => surface.show(crypto.randomUUID(), with_)
  const page = surface.kind === 'page'
  const busy = status === 'submitted' || status === 'streaming'
  // Background jobs handed off from this chat (agents/shop-job.ts): their cards, live while one runs.
  // Background work from this chat (jobs, and team hand-offs sent to the background): live while any runs.
  const hasJobs = messages.some((m) =>
    m.parts.some(
      (p) =>
        isToolPart(p) &&
        toolName(p).startsWith('agent-') &&
        // A team hand-off still open may be working in the background (its answer comes later).
        (!toolName(p).startsWith(TEAM_TOOL_PREFIX) || p.state !== 'output-available'),
    ),
  )
  const jobs = useAssistantJobs(id, hasJobs, {
    ended: () => void showSummary(JSON.stringify(messages.at(-1))),
    runAgain: (title) => send(`Run this background job again: ${title}`),
  })

  /**
   * A job ended: the assistant writes its summary into the chat (a run Mastra starts), so show it once it's saved.
   * The saved chat joins replies in a row into one message, so the last message's content tells, not the count.
   */
  async function showSummary(last: string) {
    for (let tries = 0; tries < 12; tries++) {
      await new Promise((r) => setTimeout(r, 5_000))
      const saved = await fetchAssistantChat(id).catch(() => null)
      if (saved && JSON.stringify(saved.messages.at(-1)) !== last) {
        // Never over newer messages already on screen (the owner may have kept chatting).
        setMessages((current) => (current.length > saved.messages.length ? current : saved.messages))
        return
      }
    }
  }
  // On the page a saved chat goes by its own name, like a document; the panel says who you're talking to.
  const { data: chats = [] } = useQuery(assistantChatsQuery)
  const named = page ? chats.find((c) => c.id === id)?.title : undefined
  const title = named ?? nameOf(agent)

  /** The reply ended: the saved chat has the added messages where the assistant read them. */
  async function showWithAdded() {
    const saved = await fetchAssistantChat(id).catch(() => null)
    if (saved) setMessages(saved.messages)
    added.current = []
    setAddedShown([])
  }

  /** While a reply is being written, the message joins it (read at its next step), else it waits for the end. */
  async function addToReply(content: string) {
    setText('')
    const message = { id: crypto.randomUUID(), text: content }
    added.current = [...added.current, message]
    setAddedShown(added.current)
    try {
      await addToAssistantReply(id, content)
    } catch {
      // The reply finished first: send it as a new message.
      added.current = added.current.filter((m) => m.id !== message.id)
      setAddedShown(added.current)
      void sendMessage({ text: content }, { body: { agent } })
    }
  }

  function send(message = text) {
    const content = message.trim()
    if (busy && content && !files.length && !uploading) return void addToReply(content)
    if ((!content && !files.length) || busy || uploading) return
    setText('')
    const attached = files
    setFiles([])
    void sendMessage(
      {
        text: content || 'Here is a file.',
        files: attached.map((f) => ({ type: 'file' as const, mediaType: f.mediaType, filename: f.name, url: f.path })),
      },
      { body: { agent } },
    )
  }

  // A plan's Approve or what to change: the paused run carries on in the same reply.
  const answerPlan = ({ runId, resumeData }: PlanAnswer) => {
    if (busy) return
    void sendMessage(undefined, { body: { agent, runId, resumeData } })
  }

  async function attach(list: FileList | null) {
    for (const file of Array.from(list ?? []).slice(0, 5)) {
      setUploading((n) => n + 1)
      try {
        const saved = await uploadAssistantFile(file)
        setFiles((prev) => [...prev, saved])
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not attach the file')
      } finally {
        setUploading((n) => n - 1)
      }
    }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }
  // A link in a reply goes to that page (which closes the panel: its state is in this page's URL).
  const go = (href: string) => void router.history.push(href)
  const last = messages.at(-1)
  // The page keeps the conversation to a readable width.
  const column = page ? 'mx-auto w-full max-w-3xl' : undefined
  // A new chat on the page starts in the middle; the panel is too narrow for that.
  const start = page && messages.length === 0

  const composer = (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <RunningJobs jobs={jobs} />
      {files.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {files.map((f) => (
            <FileChip
              key={f.path}
              name={f.name}
              onRemove={() => setFiles((prev) => prev.filter((x) => x.path !== f.path))}
            />
          ))}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,.pdf,image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void attach(e.target.files)
          e.target.value = ''
        }}
      />
      <InputGroup>
        <InputGroupTextarea
          dir="auto"
          aria-label="Ask about your shop"
          // A new chat's box moves from the middle to the bottom after the first message: keep typing there.
          autoFocus={messages.length > 0}
          rows={1}
          placeholder="Ask anything about your shop…"
          value={text}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-32 min-h-10"
        />
        <InputGroupAddon align="block-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            aria-label="Attach a file"
            disabled={busy || uploading > 0}
            onClick={() => picker.current?.click()}
          >
            {uploading > 0 ? <LoaderCircle className="animate-spin" /> : <Paperclip />}
          </InputGroupButton>
          {busy && (
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="outline"
              className="ms-auto rounded-full"
              aria-label="Stop"
              onClick={() => {
                stop()
                void stopAssistantChat(id).catch(() => undefined)
              }}
            >
              <Square className="fill-current" />
            </InputGroupButton>
          )}
          {/* While it replies, a message joins the reply. */}
          {(!busy || text.trim()) && (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              className={cn('rounded-full', !busy && 'ms-auto')}
              aria-label={busy ? 'Add to this reply' : 'Ask'}
              disabled={(!text.trim() && !files.length) || uploading > 0}
            >
              <ArrowUp />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  )

  return (
    <>
      {/* One row: who you're talking to, then History, New chat, the big view and Close as matching icon buttons. */}
      <header className="flex h-12 shrink-0 items-center gap-1 border-b ps-4 pe-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold">
          {messages.length === 0 && teamAgents.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="-ms-2 h-8 max-w-full gap-1 px-2 text-sm font-semibold">
                  <span className="truncate">{title}</span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {teamAgents.map((a) => (
                  <DropdownMenuItem key={a.id} onClick={() => newChat(a.id)}>
                    {a.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="block truncate">{title}</span>
          )}
        </h2>
        {/* The page lists chats on the left, except on phones, which get History and New chat here like the panel. */}
        <span className={cn('flex items-center gap-1', page && 'sm:hidden')}>
          <ChatHistory current={id} onOpen={(chat) => surface.show(chat)} onNew={() => newChat()} />
          <HeaderButton label="New chat" disabled={messages.length === 0} onClick={() => newChat()}>
            <SquarePen />
          </HeaderButton>
        </span>
        <HeaderButton
          label={page ? 'Open in side panel' : 'Open full page'}
          className="hidden text-muted-foreground sm:inline-flex"
          onClick={() => surface.resize(id)}
        >
          {page ? <Minimize2 /> : <Maximize2 />}
        </HeaderButton>
        {surface.close && (
          <HeaderButton label="Close" onClick={surface.close}>
            <X />
          </HeaderButton>
        )}
      </header>

      {start ? (
        // A new chat on the page: the box in the middle, like a fresh start, with today's suggestions under it.
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4">
          <div className="my-auto flex w-full max-w-2xl flex-col gap-6 pb-[10vh]">
            <Greeting />
            {composer}
            <Suggestions onPick={send} wrap />
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1">
            <MessageScrollerProvider autoScroll>
              <MessageScroller>
                <MessageScrollerViewport>
                  <MessageScrollerContent aria-busy={busy} className={cn('gap-5 px-4 py-4', column)}>
                    {messages.length === 0 && (
                      <p className="m-auto max-w-72 text-center text-[13px] text-muted-foreground">
                        Ask about your shop, or tell it what to change.
                      </p>
                    )}
                    {messages.map((message) => {
                      const streaming = busy && message === last
                      return (
                        <MessageScrollerItem
                          key={message.id}
                          messageId={message.id}
                          scrollAnchor={message.role === 'user'}
                        >
                          {message.role === 'user' ? (
                            <Message align="end">
                              <MessageContent>
                                {sentFiles(message).length > 0 && (
                                  <div className="flex flex-wrap justify-end gap-1.5">
                                    {sentFiles(message).map((f) => (
                                      <FileChip key={f.url} name={f.name} />
                                    ))}
                                  </div>
                                )}
                                <Bubble align="end" variant="muted">
                                  <BubbleContent>{messageText(message)}</BubbleContent>
                                </Bubble>
                              </MessageContent>
                            </Message>
                          ) : (
                            <Message>
                              <MessageContent className="gap-3">
                                <AgentSteps
                                  message={message}
                                  streaming={streaming}
                                  labels={TOOL_LABEL}
                                  describe={describeStep}
                                  jobs={jobs}
                                />
                                <PlanCards message={message} busy={busy} onLink={go} onAnswer={answerPlan} />
                                <QuestionCards message={message} busy={busy} onAnswer={send} />
                                <ToolApprovals message={message} onAnswer={addToolApprovalResponse} />
                                <MadeCards message={message} onLink={go} />
                                {messageText(message) && (
                                  <div className="text-[13px] leading-relaxed text-foreground">
                                    <Rich text={messageText(message)} onLink={go} />
                                  </div>
                                )}
                                {sharedFiles(message).map((f) => (
                                  <SharedFile key={f.url} file={f} />
                                ))}
                                {!streaming && savableStep(message) && (
                                  <SaveReport
                                    chat={id}
                                    step={savableStep(message) as string}
                                    asked={messageText(
                                      messages.slice(0, messages.indexOf(message)).findLast((m) => m.role === 'user') ??
                                        message,
                                    )}
                                    onLink={go}
                                  />
                                )}
                              </MessageContent>
                            </Message>
                          )}
                        </MessageScrollerItem>
                      )
                    })}
                    {addedShown.map((m) => (
                      <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor>
                        <Message align="end">
                          <MessageContent>
                            <Bubble align="end" variant="muted">
                              <BubbleContent>{m.text}</BubbleContent>
                            </Bubble>
                            <span className="text-end text-[11px] text-muted-foreground">Read at its next step</span>
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                    ))}
                    {status === 'submitted' && (
                      <MessageScrollerItem messageId="thinking">
                        <Trace>
                          <TraceLine status="running">
                            <TraceIcon>
                              <LoaderCircle className="animate-spin" />
                            </TraceIcon>
                            <TraceTitle>Looking into it</TraceTitle>
                          </TraceLine>
                        </Trace>
                      </MessageScrollerItem>
                    )}
                    {error && (
                      <MessageScrollerItem messageId="error">
                        <Bubble variant="destructive">
                          <BubbleContent>{error.message || 'Something went wrong. Try again.'}</BubbleContent>
                        </Bubble>
                      </MessageScrollerItem>
                    )}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                <MessageScrollerButton />
              </MessageScroller>
            </MessageScrollerProvider>
          </div>

          <div className="border-t p-3">
            <div className={cn('flex flex-col gap-2', column)}>
              {messages.length === 0 && <Suggestions onPick={send} />}
              {composer}
            </div>
          </div>
        </>
      )}
    </>
  )
}

/** A small icon button in the header, named by its tooltip. */
function HeaderButton({ label, ...props }: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground" {...props} />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** The teammate's past chats, newest first (saved for them only), and deleting one. */
function useChats(current: string, onNew: () => void) {
  const queryClient = useQueryClient()
  const { data: chats = [] } = useQuery(assistantChatsQuery)
  // Deleting asks first: a chat can't be brought back.
  const [asking, setAsking] = useState<{ id: string; title: string }>()
  const remove = useMutation({
    mutationFn: deleteAssistantChat,
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: assistantChatsQuery.queryKey })
      setAsking(undefined)
      if (id === current) onNew()
    },
    onError: (err) => toast.error(err.message),
  })
  const confirm = (
    <ConfirmDialog
      open={Boolean(asking)}
      onOpenChange={(open) => !open && setAsking(undefined)}
      title="Delete this chat?"
      desc={`“${asking?.title || 'Untitled chat'}” will be gone for good.`}
      confirmText="Delete"
      destructive
      isLoading={remove.isPending}
      handleConfirm={() => asking && remove.mutate(asking.id)}
    />
  )
  const pin = useMutation({
    mutationFn: (chat: ListedChat) => pinAssistantChat(chat.id, !chat.pinned),
    // Moves at once; the list catches up from the server after.
    onMutate: (chat) =>
      queryClient.setQueryData(assistantChatsQuery.queryKey, (list) =>
        list?.map((c) => (c.id === chat.id ? { ...c, pinned: !chat.pinned } : c)),
      ),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: assistantChatsQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  return {
    chats,
    remove: (chat: { id: string; title: string }) => setAsking(chat),
    pin: (chat: ListedChat) => pin.mutate(chat),
    confirm,
  }
}

type ChatsProps = { current: string; onOpen: (id: string) => void; onNew: () => void }

function ChatRow({
  chat,
  work,
  onRemove,
}: {
  chat: { title: string; updatedAt: string }
  work: ChatWork | undefined
  onRemove: () => void
}) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px]">{chat.title || 'Untitled chat'}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {work === 'needs' ? (
            <span className="font-medium text-primary">Needs you</span>
          ) : (
            <>
              {work === 'running' && <WorkingDot />}
              {formatDistanceToNowStrict(new Date(chat.updatedAt), { addSuffix: true })}
            </>
          )}
        </span>
      </span>
      <button
        type="button"
        aria-label="Delete chat"
        onClick={(e) => {
          e.stopPropagation()
          onRemove()
        }}
        className="rounded p-1 text-muted-foreground group-hover:opacity-100 hover:bg-background hover:text-destructive focus-visible:opacity-100 sm:opacity-0"
      >
        <Trash2 className="size-3.5" />
      </button>
    </>
  )
}

/** Past chats behind the History button, in the side panel and on phones. */
function ChatHistory({ current, onOpen, onNew }: ChatsProps) {
  const { chats, remove, confirm } = useChats(current, onNew)
  const work = useChatWork()
  return (
    <>
      {confirm}
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={chats.length === 0}>
          <HeaderButton label="History">
            <History />
          </HeaderButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Your chats</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <div className="max-h-80 overflow-y-auto">
            {chats.map((c) => (
              <DropdownMenuItem
                key={c.id}
                onClick={() => onOpen(c.id)}
                className={cn('group', c.id === current && 'bg-accent')}
              >
                <ChatRow chat={c} work={work.get(c.id)} onRemove={() => remove(c)} />
              </DropdownMenuItem>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

type ListedChat = { id: string; title: string; updatedAt: string; pinned: boolean }

/** Recent chats by when they were last used, like a chat app's sidebar. */
function groupOf(updatedAt: string) {
  const at = new Date(updatedAt)
  if (isToday(at)) return 'Today'
  if (isYesterday(at)) return 'Yesterday'
  if (differenceInCalendarDays(new Date(), at) < 7) return 'Previous 7 days'
  if (differenceInCalendarDays(new Date(), at) < 30) return 'Previous 30 days'
  return 'Older'
}

/** "5m", "3h", "2d": the row's time, short enough to sit beside the title. */

/** The chat list's filter: every chat, or only those with a job working or something waiting on you. */
type Show = 'all' | ChatWork
const SHOW: { value: Show; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'running', label: 'Working' },
  { value: 'needs', label: 'Needs you' },
]
const NONE_SHOWN: Record<ChatWork, string> = { running: 'Nothing working right now', needs: 'Nothing waits on you' }

/**
 * Past chats as a column beside the conversation, on the assistant page: pinned first, then by day. Each chat shows
 * a live dot while a job it started works, and "Needs you" while something in it waits on you; the filter on top
 * finds those.
 */
export function ChatList({ current, onOpen, onNew }: ChatsProps) {
  const { chats, remove, pin, confirm } = useChats(current, onNew)
  const work = useChatWork()
  useChatWorkFeed()
  const [show, setShow] = useState<Show>('all')
  const shown = show === 'all' ? chats : chats.filter((c) => work.get(c.id) === show)
  const groups = new Map<string, ListedChat[]>()
  for (const chat of shown) {
    const group = chat.pinned ? 'Pinned' : groupOf(chat.updatedAt)
    groups.set(group, [...(groups.get(group) ?? []), chat])
  }
  const ordered = [...groups].sort(([a], [b]) => (a === 'Pinned' ? -1 : b === 'Pinned' ? 1 : 0))
  const count = (s: Show) => (s === 'all' ? 0 : chats.filter((c) => work.get(c.id) === s).length)
  return (
    <nav aria-label="Your chats" className="hidden w-64 shrink-0 flex-col border-e bg-sidebar sm:flex">
      <div className="flex h-12 shrink-0 items-center ps-4 pe-2 text-xs font-medium text-muted-foreground">
        <span className="flex-1">Your chats</span>
        <HeaderButton label="New chat" onClick={onNew}>
          <SquarePen />
        </HeaderButton>
      </div>
      {confirm}
      {chats.length > 0 && (
        <fieldset aria-label="Show" className="mx-2 mb-3 flex rounded-lg bg-muted p-0.5 text-xs">
          {SHOW.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={show === s.value}
              onClick={() => setShow(s.value)}
              className={cn(
                'flex h-6 flex-auto items-center justify-center gap-1 rounded-md px-2 whitespace-nowrap text-muted-foreground hover:text-foreground',
                show === s.value && 'bg-background text-foreground shadow-xs',
              )}
            >
              {s.label}
              {count(s.value) > 0 && <span className="text-faint-foreground tabular-nums">{count(s.value)}</span>}
            </button>
          ))}
        </fieldset>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-3">
        {chats.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No chats yet</p>}
        {show !== 'all' && shown.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">{NONE_SHOWN[show]}</p>
        )}
        {ordered.map(([group, list]) => (
          <section key={group} aria-label={group} className="flex flex-col gap-0.5">
            <h3 className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {group === 'Pinned' && <Pin className="size-3" />}
              {group}
            </h3>
            {list.map((chat) => (
              <ChatListRow
                key={chat.id}
                chat={chat}
                work={work.get(chat.id)}
                current={chat.id === current}
                onOpen={() => onOpen(chat.id)}
                onPin={() => pin(chat)}
                onRemove={() => remove(chat)}
              />
            ))}
          </section>
        ))}
      </div>
    </nav>
  )
}

/** A job working in a chat: the same live dot as the menu's. */
function WorkingDot() {
  return (
    <span className="relative flex size-1.5 shrink-0" title="A job is working">
      <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
      <span className="relative size-1.5 rounded-full bg-success" />
      <span className="sr-only">Working</span>
    </span>
  )
}

/**
 * One chat in the column: its title and how long ago, lifting into a card on hover (and for the open chat), with a
 * menu to pin or delete it in place of the time.
 */
function ChatListRow({
  chat,
  work,
  current,
  onOpen,
  onPin,
  onRemove,
}: {
  chat: ListedChat
  work: ChatWork | undefined
  current: boolean
  onOpen: () => void
  onPin: () => void
  onRemove: () => void
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: the row holds its own menu button, so it can't be a <button>
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
      aria-current={current ? 'true' : undefined}
      className={cn(
        'group/row relative flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-foreground/80 ring-1 ring-transparent transition-[background-color,box-shadow,color] duration-150',
        'hover:bg-background hover:text-foreground hover:shadow-xs hover:ring-border/70',
        'has-[[data-state=open]]:bg-background has-[[data-state=open]]:shadow-xs has-[[data-state=open]]:ring-border/70',
        current && 'bg-background font-medium text-foreground shadow-xs ring-border/70',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{chat.title || 'Untitled chat'}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums group-hover/row:hidden group-has-[[data-state=open]]/row:hidden">
        {work === 'needs' ? (
          <span className="font-medium text-primary">Needs you</span>
        ) : (
          <>
            {work === 'running' && <WorkingDot />}
            {/* Pinning counts as using it (Mastra's thread update), so a pinned chat's time says nothing. */}
            {chat.pinned ? null : shortAgo(chat.updatedAt)}
          </>
        )}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Chat options"
            onClick={(e) => e.stopPropagation()}
            className="hidden size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground group-hover/row:flex hover:bg-accent hover:text-foreground focus-visible:flex data-[state=open]:flex data-[state=open]:bg-accent"
          >
            <Ellipsis className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={onPin}>
            {chat.pinned ? <PinOff /> : <Pin />}
            {chat.pinned ? 'Unpin' : 'Pin'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/**
 * A connector tool on "Ask me" waiting for the owner: what it would do, with Approve and Decline. The answer goes
 * back with the chat and the server carries on (or tells the assistant it was declined).
 */
