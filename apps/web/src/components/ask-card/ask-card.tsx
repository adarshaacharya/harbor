import type { AskRisk, AskUndo } from '@harbor/shared'
import { formatDistanceToNowStrict } from 'date-fns'
import { AlertTriangle, Ban, Check, Clock, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const RISK: Record<AskRisk, { label: string; className: string }> = {
  low: { label: 'Low risk', className: 'bg-muted text-muted-foreground' },
  medium: { label: 'Medium risk', className: 'bg-warning/15 text-warning-foreground' },
  high: { label: 'High risk', className: 'bg-destructive/10 text-destructive' },
}

const UNDO: Record<AskUndo, string> = { yes: 'Can undo', partly: 'Partly undoable', no: 'Can’t undo' }

/** What the card is in now, when it's no longer simply waiting. */
export type AskState =
  | { is: 'waiting' }
  | { is: 'changed'; why: string }
  | { is: 'blocked'; why: string }
  | { is: 'failed'; why: string }
  | { is: 'applied'; by?: string }

const BANNER = {
  changed: { icon: RefreshCw, lead: 'Changed since you saw it.', className: 'border-warning/40 bg-warning/10' },
  blocked: { icon: Ban, lead: 'Can’t be approved.', className: 'border-destructive/30 bg-destructive/5' },
  failed: { icon: AlertTriangle, lead: 'Didn’t go through.', className: 'border-destructive/30 bg-destructive/5' },
  applied: { icon: Check, lead: 'Done.', className: 'border-success/30 bg-success/5' },
} as const

/**
 * One card for everything that waits for a person, wherever it shows (an assistant chat, a customer chat, a phone
 * notification): what it is and what's at stake, who asked, what changes, and the buttons.
 */
export function AskCard({
  kind,
  risk,
  undo,
  expiresAt,
  title,
  from,
  rule,
  state = { is: 'waiting' },
  children,
  actions,
  className,
}: {
  /** A short chip naming what it's about ("Money", "Price"), when the place doesn't already say. */
  kind?: string
  risk?: AskRisk
  undo?: AskUndo
  expiresAt?: string | null
  title: ReactNode
  /** Who or what asked, and where ("Sales agent · Chloe's chat"). */
  from?: ReactNode
  /** The line of the shop's rules it follows, checked to be really there. */
  rule?: { skill: string; line: number; text: string } | null
  state?: AskState
  children?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  const banner = state.is === 'waiting' ? null : BANNER[state.is]
  const why = 'why' in state ? state.why : state.is === 'applied' && state.by ? `By ${state.by}.` : null
  return (
    <div className={cn('flex flex-col gap-2.5 rounded-xl border bg-card p-3 text-[13px]', className)}>
      {banner && (
        <p role="status" className={cn('flex gap-2 rounded-md border px-2.5 py-2', banner.className)}>
          <banner.icon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b className="font-medium text-foreground">{banner.lead}</b>{' '}
            {why && <span className="text-muted-foreground">{why}</span>}
          </span>
        </p>
      )}
      {(kind || risk || undo || expiresAt) && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {kind && <Chip className="bg-primary/10 text-primary">{kind}</Chip>}
          {risk && <Chip className={RISK[risk].className}>{RISK[risk].label}</Chip>}
          {undo && <Chip className="bg-muted text-muted-foreground">{UNDO[undo]}</Chip>}
          <span className="flex-1" />
          {expiresAt && state.is === 'waiting' && <Deadline at={expiresAt} />}
        </div>
      )}
      <div className="flex flex-col gap-0.5">
        <p className="font-medium text-foreground">{title}</p>
        {from && <p className="text-xs text-muted-foreground">{from}</p>}
        {rule && (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              Following {rule.skill}, line {rule.line}:
            </span>{' '}
            “{rule.text}”
          </p>
        )}
      </div>
      {children}
      {actions}
    </div>
  )
}

function Chip({ className, children }: { className: string; children: ReactNode }) {
  return <span className={cn('rounded px-1.5 py-px font-medium', className)}>{children}</span>
}

/** "Expires in 3 h": when silence becomes no. */
function Deadline({ at }: { at: string }) {
  const when = new Date(at)
  const past = when.getTime() <= Date.now()
  return (
    <span className="flex items-center gap-1 text-muted-foreground">
      <Clock className="size-3" />
      {past ? 'Expired' : `Expires in ${formatDistanceToNowStrict(when)}`}
    </span>
  )
}
