import { type ApprovalCard, declinedBecause, formatMoney } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import type { UIMessage } from 'ai'
import { ShieldQuestion } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { workspaceQuery } from '@/lib/api'
import { isToolPart, toolName } from './chat-parts'

type Answer = { id: string; approved: boolean; reason?: string }

type ProductInput = {
  name?: string
  description?: string
  category?: string
  images?: string[]
  variants?: { label: string; price: number; stock: number }[]
}

/** Tool calls waiting for the owner's OK in this message, each as a card with Approve and Decline. */
export function ToolApprovals({ message, onAnswer }: { message: UIMessage; onAnswer: (answer: Answer) => void }) {
  const waiting = message.parts.filter(
    (p): p is Extract<typeof p, { state: 'approval-requested' }> =>
      isToolPart(p) && (p as { state?: string }).state === 'approval-requested',
  )
  if (waiting.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {waiting.map((part) => {
        const name = toolName(part as Parameters<typeof toolName>[0])
        return (
          <AnswerBox key={part.approval.id} id={part.approval.id} onAnswer={onAnswer}>
            {name === 'createProduct' ? (
              <ProductCard input={(part.input ?? {}) as ProductInput} />
            ) : isCard(part.input) ? (
              <ChangeCard card={part.input} />
            ) : (
              <ConnectorCall name={name} input={part.input} />
            )}
          </AnswerBox>
        )
      })}
    </div>
  )
}

/** Approve, or Decline with an optional note the agent reads ("price is 2000"). */
function AnswerBox({
  id,
  onAnswer,
  children,
}: {
  id: string
  onAnswer: (a: Answer) => void
  children: React.ReactNode
}) {
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <div className="flex flex-col gap-2.5 rounded-[10px] border border-ai/30 bg-ai-soft/50 p-3">
      {children}
      {declining ? (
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
            className="h-8 text-sm"
          />
          <Button size="sm" type="submit" variant="secondary">
            Decline
          </Button>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => onAnswer({ id, approved: true })}>
            Approve
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDeclining(true)}>
            Decline
          </Button>
        </div>
      )}
    </div>
  )
}

/** A product the agent drafted, as it will be added. */
function ProductCard({ input }: { input: ProductInput }) {
  const { data: workspace } = useQuery(workspaceQuery)
  const money = (n: number) => (workspace ? formatMoney(n, workspace.currency) : String(n))
  const variants = input.variants ?? []
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
        <ShieldQuestion className="size-3.5 text-ai" />
        Add this product?
      </span>
      {input.images?.length ? (
        <div className="flex gap-1.5 overflow-x-auto">
          {input.images.map((src) => (
            <img key={src} src={src} alt="" className="size-20 shrink-0 rounded-md bg-muted object-cover" />
          ))}
        </div>
      ) : null}
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{input.name}</span>
        {input.category && <span className="text-xs text-muted-foreground">{input.category}</span>}
        {input.description && <p className="text-sm text-muted-foreground">{input.description}</p>}
      </div>
      {variants.length > 0 && (
        <table className="w-full text-sm">
          <tbody>
            {variants.map((v) => (
              <tr key={v.label} className="border-t first:border-t-0">
                <td className="py-1">{v.label === 'Default' ? input.name : v.label}</td>
                <td className="py-1 text-right tabular-nums">{money(v.price)}</td>
                <td className="py-1 pl-3 text-right text-muted-foreground tabular-nums">{v.stock} in stock</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const SHOWN_ROWS = 30

/** Our own tools describe what they'll do as a card (see their display transform on the server). */
const isCard = (input: unknown): input is ApprovalCard =>
  typeof input === 'object' && input !== null && typeof (input as ApprovalCard).title === 'string'

/** Changes checked against the shop: each old → new, and anything left out. */
function ChangeCard({ card }: { card: ApprovalCard }) {
  const rows = card.rows ?? []
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
        <ShieldQuestion className="size-3.5 text-ai" />
        {card.title}
      </span>
      {rows.length > 0 && (
        <ul className="max-h-64 overflow-y-auto rounded-lg border bg-background text-[12px]">
          {rows.slice(0, SHOWN_ROWS).map((r) => (
            <li key={r.name} className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0">
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              {r.from && <span className="text-muted-foreground tabular-nums line-through">{r.from}</span>}
              <span className="font-medium tabular-nums">{r.to}</span>
            </li>
          ))}
          {rows.length > SHOWN_ROWS && (
            <li className="px-2.5 py-1.5 text-muted-foreground">and {rows.length - SHOWN_ROWS} more</li>
          )}
        </ul>
      )}
      {card.notes?.map((note) => (
        <p key={note} className="text-sm whitespace-pre-line text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  )
}

/** A connected app's action on "Ask me": what it wants to do, with what it would send. */
function ConnectorCall({ name, input }: { name: string; input: unknown }) {
  const [connector, ...rest] = name.split('_')
  const shown = JSON.stringify(input ?? {}, null, 1)
  return (
    <>
      <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
        <ShieldQuestion className="size-3.5 text-ai" />
        Allow {connector} to {rest.join(' ').replaceAll('_', ' ')}?
      </span>
      {shown !== '{}' && (
        <pre className="max-h-32 overflow-auto rounded-md bg-background px-2.5 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
          {shown}
        </pre>
      )}
    </>
  )
}
