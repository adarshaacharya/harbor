import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronRight, Copy } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/** Pieces both groups on Settings › MCP & message apps share: the app's mark, its card, steps and copyable text. */

export const copy = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`))

export const ago = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true })

/** An app's logo in a rounded tile; brand-coloured tiles pass their own classes. */
export function AppMark({
  children,
  className,
  size = 'md',
}: {
  children: ReactNode
  className?: string
  size?: 'md' | 'lg'
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-[9px] border bg-background [&_img]:size-[55%] [&_svg]:size-[55%]',
        size === 'md' ? 'size-9' : 'size-10',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** A green dot for on, grey for not yet. */
export function StatusDot({ on }: { on: boolean }) {
  return <span className={cn('size-1.5 shrink-0 rounded-full', on ? 'bg-success' : 'bg-faint-foreground')} />
}

/** A whole card that opens the app's dialog, in the style of the Agents page cards. */
export function AppCard({
  mark,
  name,
  line,
  status,
  on,
}: {
  mark: ReactNode
  name: string
  line: string
  status: ReactNode
  on: boolean
}) {
  return (
    <DialogTrigger asChild>
      <button
        type="button"
        className="flex h-full w-full flex-col gap-3 rounded-[10px] border p-3.5 text-start transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="flex items-center gap-3">
          {mark}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground">{name}</span>
            <span className="truncate text-xs text-muted-foreground">{line}</span>
          </span>
        </span>
        <span
          className={cn(
            'mt-auto flex items-center gap-1.5 border-t pt-2.5 text-xs',
            on ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <StatusDot on={on} />
          <span className="min-w-0 truncate">{status}</span>
          <ChevronRight className="ms-auto size-3.5 shrink-0 text-muted-foreground" />
        </span>
      </button>
    </DialogTrigger>
  )
}

/** Numbered steps; a step may hold a command or address to copy. */
export function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-3.5 text-[13px]">
      {steps.map((step, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed list
        <li key={i} className="flex gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium tabular-nums">
            {i + 1}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">{step}</div>
        </li>
      ))}
    </ol>
  )
}

/** Text to paste somewhere else (a command, an address, a config), with a copy button. */
export function CopyBlock({ text, what }: { text: string; what: string }) {
  return (
    <div className="flex items-start gap-1 rounded-md border bg-muted/50 py-1 ps-2.5 pe-1">
      <pre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-foreground">
        {text}
      </pre>
      <Button size="icon-xs" variant="ghost" aria-label={`Copy ${what.toLowerCase()}`} onClick={() => copy(text, what)}>
        <Copy />
      </Button>
    </div>
  )
}

/** A heading inside a dialog, for its smaller parts. */
export function Part({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}
