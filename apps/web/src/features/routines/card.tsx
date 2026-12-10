import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The grid every card on the page sits in, the same as the Agents page's. */
export const CARD_GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'

/** A routine at set times: the ones this page lists (follow-ups and event ones live on each agent's Triggers). */
export const isTimed = (r: { followUp: unknown; trigger: { type: string } }) =>
  !r.followUp && r.trigger.type !== 'event'

/**
 * A card on the Routines page, the same shape as the agent, skill and prebuilt cards: its icon, name and what it
 * does, when it runs, and a footer with how it's doing and its action. The name opens it; the whole card is its target.
 */
export function RoutineCard({
  icon,
  name,
  does,
  when,
  off,
  onOpen,
  status,
  action,
}: {
  icon: ReactNode
  name: string
  does: string
  when: string
  off?: boolean
  onOpen: () => void
  status: ReactNode
  action?: ReactNode
}) {
  return (
    <li
      className={cn(
        'relative flex h-full flex-col gap-3 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40',
        off && 'bg-muted/40',
      )}
    >
      <span className="flex items-start gap-3">
        {icon}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              'truncate text-start font-medium after:absolute after:inset-0 after:rounded-[10px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring',
              off ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {name}
          </button>
          <span className="line-clamp-2 text-muted-foreground">{does}</span>
        </span>
      </span>
      <span className="truncate text-foreground">{when}</span>
      <span className="relative z-10 mt-auto flex min-h-7 items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground">
        <span className="flex min-w-0 flex-1 items-center">{status}</span>
        {action}
      </span>
    </li>
  )
}

const DOT = {
  on: 'bg-success',
  off: 'bg-faint-foreground',
  bad: 'bg-destructive',
  warn: 'bg-warning',
  needs: 'bg-primary',
} as const

/** The footer's status: a dot and a few words; a live ring while it runs; red only when something went wrong. */
export function Dot({ tone, live, children }: { tone: keyof typeof DOT; live?: boolean; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="relative flex size-1.5 shrink-0">
        {live && (
          <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
        )}
        <span className={cn('relative size-1.5 rounded-full', DOT[tone])} />
      </span>
      <span
        className={cn(
          'truncate',
          tone === 'bad' && 'font-medium text-destructive',
          tone === 'warn' && 'text-warning-foreground',
          tone === 'needs' && 'font-medium text-primary',
        )}
      >
        {children}
      </span>
    </span>
  )
}
