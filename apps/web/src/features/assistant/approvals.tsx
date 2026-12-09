import { type ApprovalCard, type ConnectorItem, declinedBecause, MONEY_ALLOW_ACTIONS } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UIMessage } from 'ai'
import { toast } from 'sonner'
import { ApproveMenu, AskCard, CardBody, DeclineButton, PageLink, toastAllowed } from '@/components/ask-card'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { allowToolCall, changeConnector, connectorsQuery } from '@/lib/api'
import { isToolPart, toolName } from './chat-parts'

type Answer = { id: string; approved: boolean; reason?: string }

/** Tool calls waiting for the owner's OK in this message, each as a card with Approve and Decline. */
export function ToolApprovals({ message, onAnswer }: { message: UIMessage; onAnswer: (answer: Answer) => void }) {
  const waiting = message.parts.filter(
    (p): p is Extract<typeof p, { state: 'approval-requested' }> =>
      isToolPart(p) && (p as { state?: string }).state === 'approval-requested',
  )
  const canChangeSettings = useAbility().can('update', 'Workspace')
  const { data: connectors = [] } = useQuery({ ...connectorsQuery, enabled: waiting.length > 0 && canChangeSettings })
  if (waiting.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {waiting.map((part) => {
        const { name, input } = asked(message, part)
        if (!isCard(input))
          return (
            <ConnectorCall
              key={part.approval.id}
              name={name}
              input={input}
              allowable={allowableTool(connectors, name)}
              onAnswer={(a) => onAnswer({ id: part.approval.id, ...a })}
            />
          )
        return (
          <ChangeCard
            key={part.approval.id}
            card={input}
            tool={name}
            toolCallId={part.toolCallId}
            onAnswer={(a) => onAnswer({ id: part.approval.id, ...a })}
          />
        )
      })}
    </div>
  )
}

type Waiting = { toolCallId: string; input?: unknown; type: string }

/**
 * The tool call that is really waiting. A specialist's change pauses the operations agent's hand-off, so the hand-off
 * part waits while Mastra names the specialist's tool and its card in a `data-tool-call-approval` part.
 */
function asked(message: UIMessage, part: Waiting): { name: string; input: unknown } {
  const own = { name: toolName(part as Parameters<typeof toolName>[0]), input: part.input }
  const data = message.parts.find(
    (p): p is { type: 'data-tool-call-approval'; id?: string; data: { toolName?: string; args?: unknown } } =>
      p.type === 'data-tool-call-approval' && (p as { id?: string }).id === part.toolCallId,
  )
  const inner = data?.data
  return inner?.toolName && inner.toolName !== own.name ? { name: inner.toolName, input: inner.args } : own
}

/** Our own tools send what they'll do as a card (their display transform on the server); connector tools don't. */
const isCard = (input: unknown): input is ApprovalCard =>
  typeof input === 'object' && input !== null && typeof (input as ApprovalCard).title === 'string'

/** A change the assistant asked to make, on the shared card; its Approve menu can widen the yes for this chat. */
function ChangeCard({
  card,
  tool,
  toolCallId,
  onAnswer,
}: {
  card: ApprovalCard
  tool: string
  toolCallId: string
  onAnswer: (a: { approved: boolean; reason?: string }) => void
}) {
  const queryClient = useQueryClient()
  const money = MONEY_ALLOW_ACTIONS.includes(tool)
  const plan = Boolean(card.steps?.length)
  // The chat approves the card itself; a wider yes is saved first from the ask its tool call wrote.
  const widen = useMutation({
    mutationFn: (choice: Parameters<typeof allowToolCall>[1]) => allowToolCall(toolCallId, choice),
    onSuccess: (r, choice) => toastAllowed(queryClient, 'Approved', choice, r.ruleId),
    onError: (err) => toast.error(`Approved, but it will still ask: ${err.message}`),
    onSettled: () => onAnswer({ approved: true }),
  })
  return (
    <AskCard
      kind={money ? 'Money' : undefined}
      risk={card.risk}
      undo={card.undo}
      title={<PageLink href={card.link}>{card.title}</PageLink>}
      state={card.blocked ? { is: 'blocked', why: card.blocked } : undefined}
    >
      <CardBody card={card} />
      {!card.blocked && (
        <div className="flex flex-wrap gap-2">
          <ApproveMenu
            allow={money || plan || card.risk === 'high' ? null : { chat: true, agent: 'assistant' }}
            disabled={widen.isPending}
            onApprove={(choice) => (choice ? widen.mutate(choice) : onAnswer({ approved: true }))}
          />
          <DeclineButton onDecline={(reason) => onAnswer({ approved: false, reason: declinedBecause(reason) })} />
        </div>
      )}
    </AskCard>
  )
}

/**
 * Approve or Decline (with a note the agent reads) for a change answered somewhere other than its chat, like a
 * specialist's task.
 */
export function Answers({ onAnswer }: { onAnswer: (a: { approved: boolean; reason?: string }) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ApproveMenu allow={null} onApprove={() => onAnswer({ approved: true })} />
      <DeclineButton onDecline={(reason) => onAnswer({ approved: false, reason: declinedBecause(reason) })} />
    </div>
  )
}

type Allowable = { connector: ConnectorItem; tool: string }

/** A connected service's tool on "Ask me" that can be set to Auto (never one that moves money). */
function allowableTool(connectors: ConnectorItem[], key: string): Allowable | undefined {
  for (const connector of connectors) {
    const tool = connector.tools.find((t) => t.key === key)
    if (tool) return tool.mode === 'ask' && !tool.alwaysAsks ? { connector, tool: tool.name } : undefined
  }
  return undefined
}

/**
 * A connected app's action on "Ask me": what it wants to do, with what it would send. Always allow sets the tool to
 * Auto on the connector, with Undo.
 */
function ConnectorCall({
  name,
  input,
  allowable,
  onAnswer,
}: {
  name: string
  input: unknown
  allowable?: Allowable
  onAnswer: (a: { approved: boolean; reason?: string }) => void
}) {
  const queryClient = useQueryClient()
  const [connector, ...rest] = name.split('_')
  const shown = JSON.stringify(input ?? {}, null, 1)
  const setMode = (a: Allowable, mode: 'auto' | 'ask') =>
    changeConnector(a.connector.id, { modes: { [a.tool]: mode } }).then(() =>
      queryClient.invalidateQueries({ queryKey: ['connectors'] }),
    )
  const allow = useMutation({
    mutationFn: (a: Allowable) => setMode(a, 'auto'),
    onSuccess: (_, a) => {
      onAnswer({ approved: true })
      toast.success(`${a.connector.name} now does this on its own`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void setMode(a, 'ask').then(
              () => toast.success('It asks you again'),
              (err: Error) => toast.error(err.message),
            ),
        },
      })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <AskCard title={`Allow ${connector} to ${rest.join(' ').replaceAll('_', ' ')}?`}>
      {shown !== '{}' && (
        <pre className="max-h-32 overflow-auto rounded-md bg-muted px-2.5 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
          {shown}
        </pre>
      )}
      <div className="flex flex-wrap gap-2">
        <ApproveMenu allow={null} disabled={allow.isPending} onApprove={() => onAnswer({ approved: true })} />
        {allowable && (
          <Button
            size="sm"
            variant="ghost"
            disabled={allow.isPending}
            title="Approve, and stop asking for this"
            onClick={() => allow.mutate(allowable)}
          >
            Always allow
          </Button>
        )}
        <DeclineButton onDecline={(reason) => onAnswer({ approved: false, reason: declinedBecause(reason) })} />
      </div>
    </AskCard>
  )
}
