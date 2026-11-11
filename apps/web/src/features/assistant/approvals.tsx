import { type ApprovalCard, type ConnectorItem, declinedBecause } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UIMessage } from 'ai'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAbility } from '@/hooks/use-ability'
import { changeConnector, connectorsQuery } from '@/lib/api'
import { isToolPart, toolName } from './chat-parts'

type Answer = { id: string; approved: boolean; reason?: string }

const SHOWN_ROWS = 30
const LONG_VALUE = 32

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
        return (
          <div key={part.approval.id} className="flex flex-col gap-2.5 rounded-xl border bg-card p-3">
            {isCard(input) ? <Card card={input} /> : <ConnectorCall name={name} input={input} />}
            <Answers
              id={part.approval.id}
              onAnswer={onAnswer}
              allowable={isCard(input) ? undefined : allowableTool(connectors, name)}
            />
          </div>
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

/** What will happen: a title, photos, short notes, and each change old → new; a plan lists its changes in order. */
export function Card({ card }: { card: ApprovalCard }) {
  const rows = card.rows ?? []
  return (
    <>
      <p className="text-[13px] font-medium text-foreground">
        <PageLink href={card.link}>{card.title}</PageLink>
      </p>
      {card.steps?.length ? (
        <ol className="flex max-h-80 flex-col gap-2.5 overflow-y-auto">
          {card.steps.map((step, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps run in this order
            <li key={i} className="flex gap-2">
              <span className="w-4 shrink-0 text-[13px] text-muted-foreground tabular-nums">{i + 1}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Card card={{ ...step, title: step.title.replace(/\?$/, '') }} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {card.images?.length ? (
        <div className="flex gap-1.5 overflow-x-auto">
          {card.images.map((src) => (
            <img key={src} src={src} alt="" className="size-16 shrink-0 rounded-md bg-muted object-cover" />
          ))}
        </div>
      ) : null}
      {card.notes?.map((note) => (
        <p key={note} className="text-[13px] whitespace-pre-line text-muted-foreground">
          {note}
        </p>
      ))}
      {rows.length > 0 && (
        <ul className="max-h-64 divide-y overflow-y-auto text-[13px]">
          {rows.slice(0, SHOWN_ROWS).map((r) =>
            // Words (an intro, a list of products) go under their label; numbers stay on the same line.
            r.to.length > LONG_VALUE || (r.from?.length ?? 0) > LONG_VALUE ? (
              <li key={r.name} className="flex flex-col gap-0.5 py-1.5">
                <span className="text-xs text-muted-foreground">
                  <PageLink href={r.link}>{r.name}</PageLink>
                </span>
                {r.from && <span className="text-muted-foreground line-through">{r.from}</span>}
                <span className="text-foreground">{r.to}</span>
              </li>
            ) : (
              <li key={r.name} className="flex items-baseline gap-2 py-1.5">
                <span className="min-w-0 flex-1 truncate">
                  <PageLink href={r.link}>{r.name}</PageLink>
                </span>
                {r.from && <span className="text-muted-foreground tabular-nums line-through">{r.from}</span>}
                <span className="font-medium tabular-nums">{r.to}</span>
              </li>
            ),
          )}
          {rows.length > SHOWN_ROWS && (
            <li className="py-1.5 text-muted-foreground">and {rows.length - SHOWN_ROWS} more</li>
          )}
        </ul>
      )}
    </>
  )
}

/** Opens the page in a new tab, so the card stays here while the owner looks. */
function PageLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href) return children
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
      {children}
    </a>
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
 * Approve, or Decline with an optional note the agent reads ("price is 2000"). A connected service's tool also gets
 * Always allow: approved, and set to Auto on the connector, with Undo.
 */
export function Answers({
  id,
  onAnswer,
  allowable,
}: {
  id: string
  onAnswer: (a: Answer) => void
  allowable?: Allowable
}) {
  const queryClient = useQueryClient()
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const setMode = (a: Allowable, mode: 'auto' | 'ask') =>
    changeConnector(a.connector.id, { modes: { [a.tool]: mode } }).then(() =>
      queryClient.invalidateQueries({ queryKey: ['connectors'] }),
    )
  const allow = useMutation({
    mutationFn: (a: Allowable) => setMode(a, 'auto'),
    onSuccess: (_, a) => {
      onAnswer({ id, approved: true })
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
  if (declining) {
    return (
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          onAnswer({ id, approved: false, reason: declinedBecause(reason) })
        }}
      >
        <Input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="What to change (optional)"
          className="h-8 text-[13px]"
        />
        <Button size="sm" type="submit" variant="secondary">
          Decline
        </Button>
      </form>
    )
  }
  return (
    <div className="flex gap-2">
      <Button size="sm" disabled={allow.isPending} onClick={() => onAnswer({ id, approved: true })}>
        Approve
      </Button>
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
      <Button size="sm" variant="ghost" disabled={allow.isPending} onClick={() => setDeclining(true)}>
        Decline
      </Button>
    </div>
  )
}

/** A connected app's action on "Ask me": what it wants to do, with what it would send. */
function ConnectorCall({ name, input }: { name: string; input: unknown }) {
  const [connector, ...rest] = name.split('_')
  const shown = JSON.stringify(input ?? {}, null, 1)
  return (
    <>
      <p className="text-[13px] font-medium text-foreground">
        Allow {connector} to {rest.join(' ').replaceAll('_', ' ')}?
      </p>
      {shown !== '{}' && (
        <pre className="max-h-32 overflow-auto rounded-md bg-muted px-2.5 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
          {shown}
        </pre>
      )}
    </>
  )
}
