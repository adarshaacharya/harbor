import { useChat } from '@ai-sdk/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from 'ai'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  ArrowUp,
  ChevronDown,
  History,
  LoaderCircle,
  MessageSquareText,
  Paperclip,
  ShieldQuestion,
  Square,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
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
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Message, MessageContent } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { useAgents } from '@/features/agents/use-agents'
import { assistantChatsQuery, deleteAssistantChat, fetchAssistantChat, uploadAssistantFile } from '@/lib/api'
import { AgentSteps, agentTransport, isToolPart, messageText, toolName } from './chat-parts'
import { type Attachment, FileChip, SharedFile, sentFiles, sharedFiles } from './files'
import { onOpenAssistant } from './open'

const STARTERS = [
  'How were sales this week?',
  'Which chats are waiting for a reply?',
  'What is running low on stock?',
  'Chart my sales by category this month',
  'Show orders to confirm',
  'Every Friday, tell me what sold slowly',
]

const TOOL_LABEL: Record<string, string> = {
  shopStats: 'Looked at sales and chats',
  findOrders: 'Looked up orders',
  findCustomers: 'Looked up customers',
  findChats: 'Looked through chats',
  stockLevels: 'Checked stock',
  updateStock: 'Stock change',
  updatePrice: 'Price change',
  applyChanges: 'Changes to approve',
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

/** Tools that change something are called first with confirmed=false (a preview), then with true after a yes. */
const CHANGE_TOOLS = new Set([
  'updateStock',
  'updatePrice',
  'applyChanges',
  'orderAction',
  'setAi',
  'messageCustomer',
  'createRoutine',
  'changeRoutine',
])

/** The turn ends on a preview that waits for a yes. */
function awaitsConfirmation(message: UIMessage) {
  return message.parts.some(
    (p) =>
      isToolPart(p) &&
      CHANGE_TOOLS.has(toolName(p)) &&
      p.state === 'output-available' &&
      (p.input as { confirmed?: boolean } | undefined)?.confirmed === false,
  )
}

type BulkChange = { name: string; from: string; to: string }

/** The many changes a bulk preview lists, from the turn's last preview. */
function bulkChanges(message: UIMessage): BulkChange[] {
  for (const p of [...message.parts].reverse()) {
    if (isToolPart(p) && toolName(p) === 'applyChanges' && p.state === 'output-available') {
      const out = p.output as { needsConfirmation?: boolean; changes?: BulkChange[] }
      return out?.needsConfirmation && out.changes ? out.changes : []
    }
  }
  return []
}

const SHOWN_CHANGES = 30

/** "Ask your shop": questions about chats, orders, sales and stock, and confirmed changes, from anywhere. */
export function AssistantSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const [uploading, setUploading] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  // Opened from elsewhere in the app (e.g. the routine dialog), with a draft to finish.
  useEffect(
    () =>
      onOpenAssistant((draft, agent) => {
        if (draft) setText(draft)
        // Asked to talk to a given agent: a fresh chat with it.
        if (agent) {
          stopRef.current?.()
          setChat({ id: crypto.randomUUID(), messages: [], agent })
        }
        onOpenChange(true)
      }),
    [onOpenChange],
  )
  // One chat at a time; a new id starts a fresh one, and History reopens a saved one with its messages.
  const [chat, setChat] = useState<{ id: string; messages: UIMessage[]; agent: string }>(() => ({
    id: crypto.randomUUID(),
    messages: [],
    agent: 'assistant',
  }))
  const stopRef = useRef<() => void>(undefined)
  const { agents, nameOf } = useAgents()
  const teamAgents = agents.filter((a) => a.kind === 'owner')
  const { messages, sendMessage, status, error, stop, addToolApprovalResponse } = useChat({
    id: chat.id,
    messages: chat.messages,
    transport: agentTransport('/api/ai/assistant/stream'),
    // After Approve or Decline on a connector tool, the server resumes the paused run (Mastra's tool approval).
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      // A confirmed change may have touched orders, stock or chats on screen.
      const changed = message.parts.some(
        (p) => isToolPart(p) && CHANGE_TOOLS.has(toolName(p)) && (p.input as { confirmed?: boolean })?.confirmed,
      )
      if (changed) void queryClient.invalidateQueries()
      void queryClient.invalidateQueries({ queryKey: assistantChatsQuery.queryKey })
    },
  })
  stopRef.current = stop
  const newChat = (agent = chat.agent) => {
    stop()
    setChat({ id: crypto.randomUUID(), messages: [], agent })
  }
  const openChat = async (id: string) => {
    if (id === chat.id) return
    stop()
    try {
      const saved = await fetchAssistantChat(id)
      setChat({ id: saved.id, messages: saved.messages, agent: saved.agentKey })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open that chat')
    }
  }
  const busy = status === 'submitted' || status === 'streaming'

  function send(message = text) {
    const content = message.trim()
    if ((!content && !files.length) || busy || uploading) return
    setText('')
    const attached = files
    setFiles([])
    void sendMessage(
      {
        text: content || 'Here is a file.',
        files: attached.map((f) => ({ type: 'file' as const, mediaType: f.mediaType, filename: f.name, url: f.path })),
      },
      { body: { agent: chat.agent } },
    )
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
  const go = (href: string) => {
    onOpenChange(false)
    void router.history.push(href)
  }
  const last = messages.at(-1)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <div className="flex items-center gap-2 pe-8">
            <SheetTitle className="flex flex-1 items-center gap-2">
              <MessageSquareText className="size-4 text-muted-foreground" />
              {chat.agent === 'assistant' ? 'Ask your shop' : nameOf(chat.agent)}
            </SheetTitle>
            <ChatHistory current={chat.id} onOpen={openChat} onNew={newChat} />
            {messages.length === 0 && teamAgents.length > 1 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7">
                    {nameOf(chat.agent)}
                    <ChevronDown data-icon="inline-end" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {teamAgents.map((a) => (
                    <DropdownMenuItem key={a.id} onClick={() => newChat(a.id)}>
                      {a.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {messages.length > 0 && (
              <Button variant="outline" size="sm" className="h-7" onClick={() => newChat()}>
                <SquarePen data-icon="inline-start" />
                New chat
              </Button>
            )}
          </div>
          <SheetDescription>
            Questions, charts, exports and spreadsheets. It asks before changing anything.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1">
          <MessageScrollerProvider autoScroll>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent aria-busy={busy} className="gap-5 px-4 py-4">
                  {messages.length === 0 && (
                    <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
                      <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        <MessageSquareText className="size-5" />
                      </span>
                      <p className="text-[13px] text-muted-foreground">
                        Ask about your shop, or tell it what to change. Try one of these:
                      </p>
                    </div>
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
                              />
                              <ToolApprovals message={message} onAnswer={addToolApprovalResponse} />
                              {messageText(message) && (
                                <div className="text-[13px] leading-relaxed text-foreground">
                                  <Rich text={messageText(message)} onLink={go} />
                                </div>
                              )}
                              {sharedFiles(message).map((f) => (
                                <SharedFile key={f.url} file={f} />
                              ))}
                              {!busy && message === last && awaitsConfirmation(message) && (
                                <Item variant="outline" size="sm" className="flex-wrap bg-ai-soft/50">
                                  <ItemMedia variant="icon">
                                    <ShieldQuestion />
                                  </ItemMedia>
                                  <ItemContent>
                                    <ItemTitle>
                                      {bulkChanges(message).length > 1
                                        ? `Make these ${bulkChanges(message).length} changes?`
                                        : 'Make this change?'}
                                    </ItemTitle>
                                    <ItemDescription>Nothing changes until you say so.</ItemDescription>
                                  </ItemContent>
                                  {bulkChanges(message).length > 0 && (
                                    <ul className="order-last max-h-64 w-full overflow-y-auto rounded-lg border bg-background text-[12px]">
                                      {bulkChanges(message)
                                        .slice(0, SHOWN_CHANGES)
                                        .map((c) => (
                                          <li
                                            key={c.name}
                                            className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0"
                                          >
                                            <span className="min-w-0 flex-1 truncate">{c.name}</span>
                                            <span className="text-muted-foreground tabular-nums line-through">
                                              {c.from}
                                            </span>
                                            <span className="font-medium tabular-nums">{c.to}</span>
                                          </li>
                                        ))}
                                      {bulkChanges(message).length > SHOWN_CHANGES && (
                                        <li className="px-2.5 py-1.5 text-muted-foreground">
                                          and {bulkChanges(message).length - SHOWN_CHANGES} more
                                        </li>
                                      )}
                                    </ul>
                                  )}
                                  <ItemActions>
                                    <Button size="sm" variant="outline" onClick={() => send('No, cancel that.')}>
                                      Cancel
                                    </Button>
                                    <Button size="sm" onClick={() => send('Yes, go ahead.')}>
                                      {bulkChanges(message).length > 1 ? 'Approve all' : 'Go ahead'}
                                    </Button>
                                  </ItemActions>
                                </Item>
                              )}
                            </MessageContent>
                          </Message>
                        )}
                      </MessageScrollerItem>
                    )
                  })}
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

        <div className="flex flex-col gap-2 border-t p-3">
          {messages.length === 0 && (
            <div className="flex scrollbar-none gap-2 overflow-x-auto overscroll-x-contain">
              {STARTERS.map((s) => (
                <Button key={s} variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => send(s)}>
                  {s}
                </Button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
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
                aria-label="Ask about your shop"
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
                {busy ? (
                  <InputGroupButton
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    className="ms-auto rounded-full"
                    aria-label="Stop"
                    onClick={() => stop()}
                  >
                    <Square className="fill-current" />
                  </InputGroupButton>
                ) : (
                  <InputGroupButton
                    type="submit"
                    size="icon-sm"
                    variant="default"
                    className="ms-auto rounded-full"
                    aria-label="Ask"
                    disabled={(!text.trim() && !files.length) || uploading > 0}
                  >
                    <ArrowUp />
                  </InputGroupButton>
                )}
              </InputGroupAddon>
            </InputGroup>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Past chats with the assistant, newest first: open one to carry on, or delete it. Saved for you only. */
function ChatHistory({ current, onOpen, onNew }: { current: string; onOpen: (id: string) => void; onNew: () => void }) {
  const queryClient = useQueryClient()
  const { data: chats = [] } = useQuery(assistantChatsQuery)
  const remove = useMutation({
    mutationFn: deleteAssistantChat,
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: assistantChatsQuery.queryKey })
      if (id === current) onNew()
    },
    onError: (err) => toast.error(err.message),
  })
  if (chats.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 text-muted-foreground">
          <History data-icon="inline-start" />
          History
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Your chats</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="max-h-80 overflow-y-auto">
          {chats.map((c) => (
            <DropdownMenuItem
              key={c.id}
              onClick={() => onOpen(c.id)}
              className={c.id === current ? 'bg-accent' : undefined}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px]">{c.title || 'Untitled chat'}</span>
                <span className="text-xs text-muted-foreground">
                  {formatDistanceToNowStrict(new Date(c.updatedAt), { addSuffix: true })}
                </span>
              </span>
              <button
                type="button"
                aria-label="Delete chat"
                onClick={(e) => {
                  e.stopPropagation()
                  remove.mutate(c.id)
                }}
                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            </DropdownMenuItem>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A connector tool on "Ask me" waiting for the owner: what it would do, with Approve and Decline. The answer goes
 * back with the chat and the server carries on (or tells the assistant it was declined).
 */
function ToolApprovals({
  message,
  onAnswer,
}: {
  message: UIMessage
  onAnswer: (answer: { id: string; approved: boolean; reason?: string }) => void
}) {
  const waiting = message.parts.filter(
    (p): p is Extract<typeof p, { state: 'approval-requested' }> =>
      isToolPart(p) && (p as { state?: string }).state === 'approval-requested',
  )
  if (waiting.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {waiting.map((part) => {
        const name = toolName(part as Parameters<typeof toolName>[0])
        const [connector, ...rest] = name.split('_')
        const input = JSON.stringify(part.input ?? {}, null, 1)
        return (
          <div
            key={part.approval.id}
            className="flex flex-col gap-2 rounded-[10px] border border-ai/30 bg-ai-soft/50 p-3"
          >
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
              <ShieldQuestion className="size-3.5 text-ai" />
              Allow {connector} to {rest.join(' ').replaceAll('_', ' ')}?
            </span>
            {input !== '{}' && (
              <pre className="max-h-32 overflow-auto rounded-md bg-background px-2.5 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
                {input}
              </pre>
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => onAnswer({ id: part.approval.id, approved: true })}>
                Approve
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onAnswer({ id: part.approval.id, approved: false, reason: 'The owner declined.' })}
              >
                Decline
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
