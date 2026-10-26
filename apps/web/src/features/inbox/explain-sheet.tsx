import type { AiRunStep } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, CircleAlert, CircleCheck, Lightbulb, Sparkles } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { explainGoalEventQuery, explainQuery, explainRoundQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)
const pretty = (value: unknown) => {
  if (value === null || value === undefined) return '—'
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text
}

/** A short line of what a tool was asked, e.g. “cotton kurta”. */
function gist(input: unknown) {
  if (!input || typeof input !== 'object') return ''
  const values = Object.values(input as Record<string, unknown>).filter(
    (v) => typeof v === 'string' || typeof v === 'number',
  )
  return values.length ? `“${values.join(', ').slice(0, 80)}”` : ''
}

function Disclosure({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: ReactNode
  children: ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-start text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')} />
        {summary}
      </button>
      {open && children}
    </div>
  )
}

function Step({ step }: { step: AiRunStep }) {
  if (step.kind === 'thinking') {
    return (
      <li className="flex gap-2.5">
        <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <p className="text-[13px] leading-relaxed text-muted-foreground italic">{step.text}</p>
      </li>
    )
  }
  const Icon = step.ok ? CircleCheck : CircleAlert
  return (
    <li className="flex gap-2.5">
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', step.ok ? 'text-success' : 'text-destructive')} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-[13px] text-foreground">
          <span className="font-medium">{step.label}</span>{' '}
          <span className="text-muted-foreground">{gist(step.input)}</span>
          <span className="ms-1.5 text-xs text-faint-foreground tabular-nums">{seconds(step.ms)}</span>
        </span>
        {step.error && <span className="text-xs text-destructive">{step.error}</span>}
        <Disclosure summary="What went in and came out">
          <div className="grid gap-1.5">
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">
              {pretty(step.input)}
            </pre>
            <pre className="max-h-56 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">
              {pretty(step.output)}
            </pre>
          </div>
        </Disclosure>
      </div>
    </li>
  )
}

/** “Why?” for one AI reply: its thinking, every tool it used, and what it was told. */
export function ExplainSheet({
  messageId,
  goalEventId = null,
  roundId = null,
  onClose,
}: {
  messageId: string | null
  /** A goal step that sent no message (it waited, finished or gave up). */
  goalEventId?: string | null
  /** A morning round of the ops agent. */
  roundId?: string | null
  onClose: () => void
}) {
  const byMessage = useQuery({ ...explainQuery(messageId ?? ''), enabled: Boolean(messageId) })
  const byGoalEvent = useQuery({ ...explainGoalEventQuery(goalEventId ?? ''), enabled: Boolean(goalEventId) })
  const byRound = useQuery({ ...explainRoundQuery(roundId ?? ''), enabled: Boolean(roundId) })
  const { data, isPending, error } = roundId ? byRound : goalEventId ? byGoalEvent : byMessage
  return (
    <Sheet
      open={messageId !== null || goalEventId !== null || roundId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-ai" />
            {goalEventId ? 'Why the AI decided this' : 'Why the AI replied this'}
          </SheetTitle>
          <SheetDescription>What it read, thought and did, step by step.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
          {isPending && <Skeleton className="h-64" />}
          {error && <p className="text-[13px] text-destructive">{error.message}</p>}
          {data && (
            <>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {[
                  data.model || 'model',
                  seconds(data.durationMs),
                  `${data.inputTokens.toLocaleString()} tokens in${data.cachedTokens ? ` (${Math.round((data.cachedTokens / Math.max(1, data.inputTokens)) * 100)}% cached)` : ''}`,
                  `${data.outputTokens.toLocaleString()} out`,
                ].map((chip) => (
                  <span key={chip} className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground tabular-nums">
                    {chip}
                  </span>
                ))}
              </div>
              <section className="flex flex-col gap-2.5">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Steps</h3>
                {data.steps.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">It answered straight away, without tools.</p>
                ) : (
                  <ol className="flex flex-col gap-3.5">
                    {data.steps.map((step, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: steps are a fixed, ordered record
                      <Step key={i} step={step} />
                    ))}
                  </ol>
                )}
              </section>
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Reply</h3>
                <p className="rounded-xl bg-ai-soft px-3 py-2 text-[13px] whitespace-pre-wrap">{data.reply || '—'}</p>
              </section>
              <Disclosure summary="What it was told (shop settings, playbooks, knowledge, customer profile)">
                <pre className="max-h-96 overflow-auto rounded-md bg-muted p-2.5 font-mono text-[11px] whitespace-pre-wrap">
                  {data.instructions}
                </pre>
              </Disclosure>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
