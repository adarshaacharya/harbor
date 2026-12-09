import { useChat } from '@ai-sdk/react'
import type { AgentSummary } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { UIMessage } from 'ai'
import { ArrowUp, LoaderCircle, Square } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { toast } from 'sonner'
import { ViewTabs } from '@/components/data/view-tabs'
import { PageHeader } from '@/components/layout/page-header'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { agentTransport, isToolPart, messageText } from '@/features/assistant/chat-parts'
import { SettingsPlaybooks } from '@/features/settings/playbooks'
import { useMountEffect } from '@/hooks/use-mount-effect'
import {
  agentsQuery,
  agentTestsQuery,
  builderChatQuery,
  playbooksQuery,
  runAgentTests,
  savePlaybook,
  startAgentBuild,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { NewAgentForm } from './new-agent'
import { Playground } from './playground'
import { AgentInstructions, GoLiveButton, IdentityEditor, NeverRules } from './settings'
import { CustomerTools, TeamTools } from './tools'

type Kind = 'customer' | 'owner'

/** Ideas to start from: each fills the box, nothing is sent until the owner does. */
const STARTERS: Record<Kind, { title: string; text: string }[]> = {
  customer: [
    {
      title: 'Returns',
      text: 'Handle returns and exchanges. Ask for a photo when something arrived damaged. Offer another size first. Never promise when a refund lands.',
    },
    {
      title: 'Size help',
      text: 'Help customers pick the right size from our size chart. Ask their usual size or height first, and say which size runs bigger.',
    },
    {
      title: 'Order tracking',
      text: 'Tell customers where their order is and when it arrives, with the tracking link. Say sorry once if it is late, and hand very late ones to me.',
    },
    {
      title: 'Wholesale',
      text: 'Answer shops that want to buy in bulk. Ask how many pieces and which products, then hand them to me with a summary. Never quote a bulk price yourself.',
    },
  ],
  owner: [
    {
      title: 'Stock checker',
      text: 'Each Monday, find sizes running low and draft orders to the suppliers for me to approve.',
    },
    {
      title: 'Daily numbers',
      text: 'Every morning, tell me yesterday’s sales, orders waiting and anything unusual, in five lines.',
    },
    {
      title: 'Post writer',
      text: 'Write posts for our Facebook and Instagram from new arrivals, in our voice, for me to approve.',
    },
    {
      title: 'Reviews',
      text: 'Read new reviews, thank happy customers and tell me about unhappy ones with what to do.',
    },
  ],
}

/**
 * New agent, Agent Architect style (Mastra's Agent Builder, Copilot Studio): the owner describes it in their own
 * words; sending starts a draft and opens the builder with their words as the first message.
 */
export function AgentBuilderStart() {
  const navigate = useNavigate()
  const [kind, setKind] = useState<Kind>('customer')
  const [text, setText] = useState('')
  const [form, setForm] = useState(false)
  const start = useMutation({
    mutationFn: () => startAgentBuild(kind),
    onSuccess: ({ id }) =>
      navigate({ to: '/agents/$agentId/build', params: { agentId: id }, search: { prompt: text.trim() } }),
    onError: (err) => toast.error(err.message),
  })
  const send = () => {
    if (text.trim().length >= 10 && !start.isPending) start.mutate()
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader title="New agent" back={{ to: '/agents', label: 'Agents' }} />
      <div className="m-auto flex w-full max-w-2xl flex-col items-center gap-6 px-4 py-12">
        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">What should this agent do?</h1>
          <p className="text-muted-foreground">
            Describe it in your own words. The AI builds it; you check it before it does anything.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 rounded-2xl border bg-background p-3 shadow-xs">
          <Textarea
            aria-label="Describe the agent"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 2000))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            rows={4}
            placeholder={STARTERS[kind][0]?.text}
            className="resize-none border-0 p-1 text-[15px] shadow-none focus-visible:ring-0"
          />
          <div className="flex items-center gap-2">
            <ViewTabs
              label="Kind of agent"
              value={kind}
              onChange={setKind}
              tabs={[
                { value: 'customer', label: 'Talks to customers' },
                { value: 'owner', label: 'Works for you' },
              ]}
            />
            <span className="flex-1" />
            <Button
              size="icon-sm"
              className="rounded-full"
              aria-label="Start building"
              disabled={text.trim().length < 10 || start.isPending}
              onClick={send}
            >
              {start.isPending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
            </Button>
          </div>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 md:grid-cols-4">
          {STARTERS[kind].map((s) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setText(s.text)}
              className="flex flex-col gap-1 rounded-xl border p-3 text-start transition-colors hover:bg-accent/60"
            >
              <span className="font-medium text-foreground">{s.title}</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{s.text}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <Link to="/agents/new/rules" className="font-medium text-foreground hover:underline">
            Bring your rules
          </Link>
          <span aria-hidden className="text-faint-foreground">
            ·
          </span>
          <button type="button" onClick={() => setForm(true)} className="text-muted-foreground hover:text-foreground">
            Fill in a form instead
          </button>
        </div>
      </div>
      <Dialog open={form} onOpenChange={setForm}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          {form && <NewAgentForm onDone={() => setForm(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The builder: chat with the Architect on the left, the agent taking shape on the right. */
export function AgentBuilderPage({ agentKey, prompt }: { agentKey: string; prompt?: string }) {
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === agentKey)
  const saved = useQuery(builderChatQuery(agentKey))
  const [trying, setTrying] = useState(false)
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title={agent?.name ?? 'New agent'}
        back={{ to: '/agents', label: 'Agents' }}
        actions={
          agent && (
            <div className="flex items-center gap-2">
              {agent.status === 'draft' && (
                <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">Draft</span>
              )}
              {agent.kind === 'customer' && (
                <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
                  Try it
                </Button>
              )}
              <Button variant="ghost" size="sm" asChild>
                <Link to="/agents/$agentId" params={{ agentId: agentKey }}>
                  Open agent
                </Link>
              </Button>
              {agent.kind === 'customer' && <GoLiveButton agent={agent} />}
            </div>
          )
        }
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <section
          aria-label="Agent Architect"
          className="flex min-h-[420px] flex-col border-b bg-sidebar md:w-[420px] md:shrink-0 md:border-e md:border-b-0"
        >
          {saved.data ? (
            <BuilderChat agentKey={agentKey} initial={saved.data.messages} prompt={prompt} />
          ) : (
            <Skeleton className="m-4 h-40 rounded-xl" />
          )}
        </section>
        <section aria-label="The agent" className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6">
          {agent ? <BuilderProfile agent={agent} /> : <Skeleton className="h-60 rounded-xl" />}
        </section>
      </div>
      {agent?.kind === 'customer' && (
        <Playground open={trying} onOpenChange={setTrying} agentKey={agentKey} name={agent.name} />
      )}
    </div>
  )
}

/** One change the Architect made, as its tool reported it; suggestions wait for the owner's Add or Dismiss. */
type Change =
  | { ok: true; did: string; value: string; suggestions?: { name: string; why: string }[] }
  | { ok: false; error: string }

function ChangeRows({ message, running, agentKey }: { message: UIMessage; running: boolean; agentKey: string }) {
  const rows = message.parts.filter(isToolPart)
  if (!rows.length) return null
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {rows.map((p) => {
        // The Reviewer, a subagent (Mastra names its tool agent-<name>): what it found, in its words.
        if (p.type === 'tool-agent-reviewer') {
          const found = String((p as { output?: { text?: string } }).output?.text ?? '').trim()
          return (
            <li key={p.toolCallId} className="flex flex-col gap-1 rounded-lg border bg-background px-2.5 py-2">
              <span className="font-medium text-foreground">Reviewer</span>
              <span className="whitespace-pre-wrap text-muted-foreground">{found || (running ? 'Checking…' : '')}</span>
            </li>
          )
        }
        const out = (p as { output?: Change }).output
        if (out?.ok && out.suggestions?.length) {
          return <Suggestions key={p.toolCallId} agentKey={agentKey} suggestions={out.suggestions} />
        }
        const done = p.state === 'output-available' && out
        return (
          <li key={p.toolCallId} className="flex items-baseline gap-2 text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 translate-y-[-1px] rounded-full',
                !done ? 'bg-muted-foreground/40' : out.ok ? 'bg-success' : 'bg-destructive',
              )}
            />
            {!done ? (
              <span>{running ? 'Working…' : 'Stopped'}</span>
            ) : out.ok ? (
              <span>
                {out.did}: <span className="font-medium text-foreground">{out.value}</span>
              </span>
            ) : (
              <span>{out.error}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function BuilderChat({ agentKey, initial, prompt }: { agentKey: string; initial: UIMessage[]; prompt?: string }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const { messages, sendMessage, status, error, stop } = useChat({
    id: `builder-${agentKey}`,
    messages: initial,
    transport: agentTransport(`/api/ai/architect/${agentKey}/stream`),
    // What it changed shows on the right as soon as it's done.
    onFinish: () => {
      void queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
    },
  })
  const busy = status === 'submitted' || status === 'streaming'
  const last = messages.at(-1)
  // A new build starts with what the owner wrote on the start screen.
  useMountEffect(() => {
    if (prompt && initial.length === 0) void sendMessage({ text: prompt })
  })
  const send = () => {
    const content = text.trim()
    if (!content || busy) return
    setText('')
    void sendMessage({ text: content })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1">
        <MessageScrollerProvider autoScroll>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent aria-busy={busy} className="gap-4 px-4 py-4">
                {messages.length === 0 && (
                  <p className="m-auto max-w-72 text-center text-muted-foreground">
                    Tell it what this agent should do, and it builds it.
                  </p>
                )}
                {messages.map((message) => {
                  const user = message.role === 'user'
                  const reply = messageText(message)
                  return (
                    <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor={user}>
                      <Message align={user ? 'end' : 'start'}>
                        <MessageContent className="gap-2">
                          {!user && (
                            <ChangeRows message={message} running={busy && message === last} agentKey={agentKey} />
                          )}
                          {reply && (
                            <Bubble align={user ? 'end' : 'start'} variant={user ? 'muted' : 'ghost'}>
                              <BubbleContent className="whitespace-pre-wrap">{reply}</BubbleContent>
                            </Bubble>
                          )}
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  )
                })}
                {status === 'submitted' && (
                  <MessageScrollerItem messageId="thinking">
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <LoaderCircle className="size-3.5 animate-spin" /> Building…
                    </span>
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
      <form
        className="border-t p-3"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <InputGroup>
          <InputGroupTextarea
            aria-label="Tell the builder what to change"
            rows={1}
            placeholder="Tell the builder what to change…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <InputGroupAddon align="inline-end">
            {busy ? (
              <InputGroupButton size="icon-xs" variant="ghost" aria-label="Stop" onClick={() => stop()}>
                <Square />
              </InputGroupButton>
            ) : (
              <InputGroupButton size="icon-xs" aria-label="Send" type="submit" disabled={!text.trim()}>
                <ArrowUp />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  )
}

/** Skills the Architect thinks may help: attached only when the owner adds them. */
function Suggestions({ agentKey, suggestions }: { agentKey: string; suggestions: { name: string; why: string }[] }) {
  const queryClient = useQueryClient()
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const [dismissed, setDismissed] = useState<string[]>([])
  const add = useMutation({
    mutationFn: async (name: string) => {
      const p = playbooks.find((x) => x.name === name)
      if (!p) throw new Error('That skill is gone')
      const { id, name: n, trigger, instructions, enabled, agents, checks } = p
      return savePlaybook(
        { name: n, trigger, instructions, enabled, checks, agents: [...new Set([...agents, agentKey])] },
        id,
      )
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const shown = suggestions.filter((s) => !dismissed.includes(s.name))
  if (!shown.length) return null
  return (
    <li className="flex flex-col gap-1.5">
      <span className="text-muted-foreground">Skills that may help:</span>
      {shown.map((s) => {
        const attached = playbooks.find((p) => p.name === s.name)?.agents.includes(agentKey)
        return (
          <div
            key={s.name}
            className="flex items-center gap-2 rounded-lg border border-dashed bg-background px-2.5 py-1.5"
          >
            <span className="min-w-0 flex-1">
              <span className="font-medium text-foreground">{s.name}</span>
              <span className="text-muted-foreground"> · {s.why}</span>
            </span>
            {attached ? (
              <span className="text-muted-foreground">Added</span>
            ) : (
              <>
                <Button size="xs" variant="outline" disabled={add.isPending} onClick={() => add.mutate(s.name)}>
                  Add
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setDismissed([...dismissed, s.name])}>
                  Dismiss
                </Button>
              </>
            )}
          </div>
        )
      })}
    </li>
  )
}

/**
 * The agent's tests (Intercom's simulations, on the shop's test chats): each a customer message and what a good
 * reply must do, answered as this agent and judged. Running them calls the AI, so it's the owner's click.
 */
function AgentTests({ agentKey }: { agentKey: string }) {
  const queryClient = useQueryClient()
  const { data: tests } = useQuery(agentTestsQuery(agentKey))
  const run = useMutation({
    mutationFn: () => runAgentTests(agentKey),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['learning', 'tests', agentKey] }),
    onError: (err) => toast.error(err.message),
  })
  if (!tests) return <Skeleton className="h-40 rounded-xl" />
  const ran = tests.filter((t) => t.last)
  const passed = ran.filter((t) => t.last?.passed).length
  return (
    <section aria-label="Tests" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {ran.length > 0 ? (
          <div className="flex w-56 flex-col gap-1.5">
            <span className="font-semibold text-foreground">
              {passed} of {ran.length} passed
            </span>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
              <span className="bg-success" style={{ width: `${(passed / ran.length) * 100}%` }} />
              <span className="bg-destructive/70" style={{ width: `${((ran.length - passed) / ran.length) * 100}%` }} />
            </div>
          </div>
        ) : (
          <span className="text-muted-foreground">
            {tests.length ? 'Not run yet.' : 'No tests yet. Ask the builder to write some.'}
          </span>
        )}
        <span className="flex-1" />
        <Button size="sm" disabled={!tests.length || run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <LoaderCircle className="animate-spin" data-icon="inline-start" /> : null}
          {run.isPending ? 'Running…' : 'Run all'}
        </Button>
      </div>
      {tests.length > 0 && (
        <ul className="flex flex-col overflow-hidden rounded-xl border">
          {tests.map((t) => (
            <li key={t.id} className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0">
              <div className="flex items-start gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">“{t.name}”</span>
                  <span className="block text-xs text-muted-foreground">Must: {t.expect}</span>
                  {t.persona && (
                    <span className="block text-xs text-muted-foreground">Simulated customer: {t.persona}</span>
                  )}
                </span>
                <span
                  className={cn(
                    'shrink-0 text-xs font-medium',
                    !t.last ? 'text-muted-foreground' : t.last.passed ? 'text-success' : 'text-destructive',
                  )}
                >
                  {!t.last ? 'Not run' : t.last.passed ? 'Passed' : 'Failed'}
                </span>
              </div>
              {t.last?.reply && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Its reply</summary>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{t.last.reply}</p>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const TABS = [
  { id: 'details', label: 'Details' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'never', label: 'Never' },
  { id: 'tests', label: 'Tests' },
  { id: 'tools', label: 'Tools' },
  { id: 'skills', label: 'Skills' },
] as const

/** The agent as it is now: the same editors as its own page, so a hand edit and the Architect's agree. */
function BuilderProfile({ agent }: { agent: AgentSummary }) {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('details')
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <div role="tablist" aria-label="Agent sections" className="flex gap-5 border-b">
        {TABS.filter((t) => (t.id !== 'never' && t.id !== 'tests') || agent.kind === 'customer').map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px border-b-2 py-2 font-medium transition-colors',
              tab === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'details' && (
        <div className="max-w-md">
          <IdentityEditor key={`${agent.name}|${agent.job}`} agent={agent} close={() => undefined} />
        </div>
      )}
      {tab === 'instructions' && (
        <AgentInstructions key={[...agent.steps, ...agent.handOver, agent.topics].join('\n')} agent={agent} />
      )}
      {tab === 'never' && <NeverRules key={agent.neverRules.join('|')} agent={agent} />}
      {tab === 'tests' && <AgentTests agentKey={agent.id} />}
      {tab === 'tools' && (agent.kind === 'customer' ? <CustomerTools agent={agent} /> : <TeamTools agent={agent} />)}
      {tab === 'skills' && <SettingsPlaybooks agent={agent.id} />}
    </div>
  )
}
