import { groupable, type TodayItem, type TodayKind } from '@harbor/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useMountEffect } from '@/hooks/use-mount-effect'
import { needsQuery } from '@/lib/api'
import { runTodayAction } from './act'

/** Seconds to change your mind after approving a group; nothing is done before they run out. */
const UNDO_SECONDS = 5

/** What a group of each kind is called, and the verb on its button. Kinds left out never go together. */
export const GROUP: Partial<Record<TodayKind, { one: string; many: string; verb: string }>> = {
  draft: { one: 'reply', many: 'replies', verb: 'Send' },
  order: { one: 'order', many: 'orders', verb: 'Confirm' },
  post: { one: 'post', many: 'posts', verb: 'Approve' },
  change: { one: 'change', many: 'changes', verb: 'Approve' },
  return: { one: 'return', many: 'returns', verb: 'Approve' },
  action: { one: 'action', many: 'actions', verb: 'Approve' },
}

export const words = (kind: TodayKind, n: number) => {
  const g = GROUP[kind]
  return g ? `${n} ${n === 1 ? g.one : g.many}` : `${n}`
}

/** Kinds with at least two items that can go together. */
export function groupKinds(items: TodayItem[]) {
  const counts = new Map<TodayKind, number>()
  for (const item of items)
    if (GROUP[item.kind] && groupable(item)) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  return new Set([...counts].filter(([, n]) => n >= 2).map(([kind]) => kind))
}

/**
 * A group approved together: five seconds with Undo, then each one runs on its own (so each gets its own checks),
 * then one summary of what went and what didn't. Money, high risk and blocked cards never get here (`groupable`).
 */
export function GroupCountdown({
  kind,
  batch,
  onUndo,
  onDone,
}: {
  kind: TodayKind
  batch: TodayItem[]
  onUndo: () => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const run = async () => {
    onDone()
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
  return <Countdown label={`${words(kind, batch.length)} approved. Nothing done yet.`} onUndo={onUndo} onDone={run} />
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
    <div role="status" className="flex items-center gap-3 bg-foreground px-3 py-2 text-background">
      <svg width="22" height="22" viewBox="0 0 36 36" aria-hidden className="shrink-0">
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
        <text x="18" y="23" textAnchor="middle" fontSize="13" fill="currentColor">
          {left}
        </text>
      </svg>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Button size="sm" variant="secondary" onClick={onUndo}>
        Undo
      </Button>
    </div>
  )
}
