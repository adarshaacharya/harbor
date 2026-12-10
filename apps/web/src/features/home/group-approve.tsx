import { formatMoney, groupable, type TodayItem, type TodayKind } from '@harbor/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Clock } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useMountEffect } from '@/hooks/use-mount-effect'
import { needsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { runTodayAction } from './act'

/** Seconds to change your mind after a group approve; nothing is done before they run out. */
const UNDO_SECONDS = 5

/** What a group of each kind is called on its chip and button. */
const GROUP: Partial<Record<TodayKind, { one: string; many: string }>> = {
  draft: { one: 'reply', many: 'replies' },
  order: { one: 'order', many: 'orders' },
  post: { one: 'post', many: 'posts' },
  change: { one: 'change', many: 'changes' },
  return: { one: 'return', many: 'returns' },
  action: { one: 'action', many: 'actions' },
}

const words = (kind: TodayKind, n: number) => {
  const g = GROUP[kind]
  return g ? `${n} ${n === 1 ? g.one : g.many}` : `${n}`
}

/** Kinds with at least two items that can go together, with how many are waiting of each. */
export function groupKinds(items: TodayItem[]) {
  const counts = new Map<TodayKind, number>()
  for (const item of items)
    if (GROUP[item.kind] && groupable(item)) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  return [...counts]
    .filter(([, n]) => n >= 2)
    .map(([kind]) => ({ kind, total: items.filter((i) => i.kind === kind).length }))
}

/** The chips that open a group approve, one per kind that has two or more to approve together. */
export function GroupChips({ items, onPick }: { items: TodayItem[]; onPick: (kind: TodayKind) => void }) {
  const kinds = groupKinds(items)
  if (kinds.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Approve together:</span>
      {kinds.map(({ kind, total }) => (
        <button
          key={kind}
          type="button"
          onClick={() => onPick(kind)}
          className="rounded-full border px-2.5 py-0.5 text-foreground hover:bg-muted"
        >
          {words(kind, total)}
        </button>
      ))}
    </div>
  )
}

/**
 * Same kind only: tick what can go, approve them together, then five seconds to undo before anything is done. Money,
 * high risk, blocked cards and drafts with a blank stay out, with why. Each one still gets its own checks when it runs.
 */
export function GroupApprove({ kind, items, onClose }: { kind: TodayKind; items: TodayItem[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const ofKind = items.filter((i) => i.kind === kind)
  const ready = ofKind.filter(groupable)
  const [picked, setPicked] = useState(() => new Set(ready.map((i) => i.id)))
  const [pending, setPending] = useState<TodayItem[] | null>(null)
  const chosen = ready.filter((i) => picked.has(i.id))
  const all = chosen.length === ready.length

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  // One by one, so each gets its own re-check; then one summary of what went and what didn't.
  const run = async (batch: TodayItem[]) => {
    setPending(null)
    onClose()
    const failed: string[] = []
    for (const item of batch) {
      try {
        await runTodayAction(item.action)
      } catch (err) {
        failed.push(`${item.title}: ${(err as Error).message}`)
      }
    }
    void queryClient.invalidateQueries({ queryKey: needsQuery.queryKey })
    const done = batch.length - failed.length
    if (failed.length === 0) toast.success(`${words(kind, done)} done`)
    else toast.error(`${done} done, ${failed.length} didn’t go through`, { description: failed.join('\n') })
  }

  if (pending)
    return (
      <section aria-label="Group approve" className="flex flex-col gap-2">
        <ul className="divide-y rounded-lg border text-muted-foreground">
          {pending.slice(0, 3).map((i) => (
            <li key={i.id} className="flex items-center gap-2.5 px-3.5 py-2">
              <Clock className="size-3.5" />
              <span className="min-w-0 flex-1 truncate">{i.title}</span>
              <span className="text-xs">Waiting…</span>
            </li>
          ))}
          {pending.length > 3 && <li className="px-3.5 py-1.5 text-xs">+ {pending.length - 3} more</li>}
        </ul>
        <Countdown
          label={`${words(kind, pending.length)} approved. Nothing done yet.`}
          onUndo={() => setPending(null)}
          onDone={() => void run(pending)}
        />
      </section>
    )

  return (
    <section aria-label="Group approve" className="flex flex-col overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2.5 border-b px-3.5 py-2">
        <Checkbox
          aria-label="Select all"
          checked={all ? true : chosen.length ? 'indeterminate' : false}
          onCheckedChange={(on) => setPicked(new Set(on ? ready.map((i) => i.id) : []))}
        />
        <span className="font-medium text-foreground">{words(kind, ofKind.length)}</span>
        <span className="text-xs text-muted-foreground">{ready.length} can go together</span>
      </div>
      <ul>
        {ofKind.map((item) => {
          const can = groupable(item)
          return (
            <li
              key={item.id}
              className={cn('flex items-center gap-3 border-b px-3.5 py-2 last:border-b-0', can ? '' : 'bg-muted/40')}
            >
              <Checkbox
                aria-label={`Select ${item.title}`}
                disabled={!can}
                checked={can && picked.has(item.id)}
                onCheckedChange={(on) => toggle(item.id, on === true)}
              />
              <span className="max-w-[55%] min-w-0 shrink-0 truncate font-medium text-foreground">{item.title}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.detail}</span>
              {item.amount != null && item.currency && (
                <span className="shrink-0 text-foreground tabular-nums">{formatMoney(item.amount, item.currency)}</span>
              )}
              {item.heldFromGroup && <span className="shrink-0 text-xs text-destructive">{item.heldFromGroup}</span>}
            </li>
          )
        })}
      </ul>
      <div className="flex items-center gap-2 bg-foreground px-3.5 py-2 text-background">
        <span className="flex-1">{chosen.length} selected</span>
        <Button size="sm" variant="ghost" className="text-background hover:bg-background/10" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" variant="secondary" disabled={chosen.length === 0} onClick={() => setPending(chosen)}>
          Approve {words(kind, chosen.length)}
        </Button>
      </div>
    </section>
  )
}

/** Five seconds, shown as a ring, with Undo; mounted only while a group waits, so it starts on mount. */
function Countdown({ label, onUndo, onDone }: { label: string; onUndo: () => void; onDone: () => void }) {
  const [left, setLeft] = useState(UNDO_SECONDS)
  useMountEffect(() => {
    const started = Date.now()
    const timer = window.setInterval(() => {
      const remaining = UNDO_SECONDS - Math.floor((Date.now() - started) / 1000)
      if (remaining <= 0) {
        window.clearInterval(timer)
        onDone()
      } else setLeft(remaining)
    }, 200)
    return () => window.clearInterval(timer)
  })
  const ring = 2 * Math.PI * 15
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg bg-foreground px-3.5 py-2.5 text-background">
      <svg width="26" height="26" viewBox="0 0 36 36" aria-hidden className="shrink-0">
        <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeOpacity={0.3} strokeWidth="3" />
        <circle
          cx="18"
          cy="18"
          r="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray={ring}
          strokeDashoffset={ring * (1 - left / UNDO_SECONDS)}
          transform="rotate(-90 18 18)"
          className="transition-[stroke-dashoffset] duration-200"
        />
        <text x="18" y="22.5" textAnchor="middle" fontSize="12" fill="currentColor">
          {left}
        </text>
      </svg>
      <span className="flex-1">{label}</span>
      <Button size="sm" variant="secondary" onClick={onUndo}>
        Undo
      </Button>
    </div>
  )
}
