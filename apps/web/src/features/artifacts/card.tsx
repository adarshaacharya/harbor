import type { ArtifactCard, ArtifactCardStep, ArtifactCompare } from '@harbor/shared'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const KIND_LABEL: Record<ArtifactCardStep['kind'], string> = {
  ask: 'Pick',
  input: 'Type',
  compare: 'Compare',
  check: 'Check',
  show: 'Note',
  do: 'Done',
}

/**
 * An artifact as the customer sees it in the chat: one card in the shop's colour, filled in step by step. The step
 * waiting for them shows its choices (or a box to type in); `onAnswer` sends a tap or what they typed.
 */
export function ArtifactCardView({
  card,
  onAnswer,
  busy,
  error,
}: {
  card: ArtifactCard
  onAnswer?: (answer: string) => void
  busy?: boolean
  error?: string | null
}) {
  return (
    <section
      aria-label={card.title}
      className="flex w-full flex-col overflow-hidden rounded-[14px] bg-background text-[13px] shadow-[0_0_0_1px] shadow-border"
    >
      <header className="flex items-center gap-2 bg-primary px-3 py-2.5 text-primary-foreground">
        <span className="font-semibold">{card.title}</span>
        {card.orderNumber && (
          <span className="ms-auto rounded-[5px] bg-primary-foreground/15 px-1.5 font-mono text-[10.5px]">
            #{card.orderNumber}
          </span>
        )}
      </header>
      <ol className="flex flex-col">
        {/* A step with nothing to show (handing back to the AI) leaves no line. */}
        {card.steps
          .filter((s) => s.text || s.kind === 'compare')
          .map((s, i) => (
            <Step key={s.id} step={s} n={i + 1} onAnswer={onAnswer} busy={busy} />
          ))}
      </ol>
      {error && (
        <p role="alert" className="border-t px-3 py-2 text-destructive">
          {error}
        </p>
      )}
      {card.status === 'done' && !card.continues && (
        <p className="m-3 mt-1 rounded-[9px] bg-success/10 px-2.5 py-2 font-medium text-success">
          {card.done ?? 'Done'} <Check className="inline size-3.5" />
        </p>
      )}
      {card.status === 'left' && <p className="border-t px-3 py-2 text-muted-foreground">Stopped here</p>}
    </section>
  )
}

function Step({
  step,
  n,
  onAnswer,
  busy,
}: {
  step: ArtifactCardStep
  n: number
  onAnswer?: (answer: string) => void
  busy?: boolean
}) {
  const waiting = !step.done
  return (
    <li className="flex flex-col gap-1.5 border-t px-3 py-2.5 first:border-t-0">
      <div className="flex items-center font-mono text-[10px] tracking-[0.05em] text-muted-foreground uppercase">
        {n} · {KIND_LABEL[step.kind]}
        {step.done && (step.kind === 'ask' || step.kind === 'input' || step.kind === 'compare') && (
          <span className="ms-auto text-success">✓ Done</span>
        )}
      </div>
      {(step.kind === 'ask' || step.kind === 'input') && <span className="text-foreground">{step.text}</span>}
      {step.compare && <CompareTable compare={step.compare} step={step} onAnswer={onAnswer} busy={busy} />}
      {step.kind === 'ask' && (
        <div className="flex flex-wrap gap-1.5">
          {step.choices?.map((c) => {
            const picked = step.done && c.label === step.answer
            return (
              <button
                key={c.id}
                type="button"
                disabled={!waiting || busy || !onAnswer}
                onClick={() => onAnswer?.(c.id)}
                className={cn(
                  'rounded-full px-2.5 py-1 font-medium text-[12px] transition-colors',
                  picked
                    ? 'bg-primary text-primary-foreground'
                    : 'text-foreground shadow-[inset_0_0_0_1px] shadow-border enabled:hover:bg-accent',
                  step.done && !picked && 'opacity-60',
                )}
              >
                {c.label}
                {c.detail && waiting && <span className="ms-1 font-normal text-muted-foreground">{c.detail}</span>}
              </button>
            )
          })}
        </div>
      )}
      {step.kind === 'input' &&
        (waiting ? (
          <TypeIn step={step} onAnswer={onAnswer} busy={busy} />
        ) : (
          <span className="font-medium">{step.answer}</span>
        ))}
      {(step.kind === 'check' || step.kind === 'do' || step.kind === 'show') && (
        <span
          className={cn(
            step.kind === 'show' ? 'text-foreground' : 'font-medium',
            step.ok === false ? 'text-muted-foreground' : step.kind !== 'show' && 'text-success',
          )}
        >
          {step.text}
          {step.ok !== false && step.kind !== 'show' && ' ✓'}
        </span>
      )}
      {step.link && (
        <a
          href={step.link}
          target="_blank"
          rel="noopener"
          className="w-fit text-[12px] font-medium text-foreground underline underline-offset-2"
        >
          Track it
        </a>
      )}
    </li>
  )
}

/**
 * Products side by side: a column each (photo, name), then each row's label across the card and its cells under
 * it, and a button under each product. Once picked, the picked one's button stays filled and the others fade.
 */
function CompareTable({
  compare,
  step,
  onAnswer,
  busy,
}: {
  compare: ArtifactCompare
  step: ArtifactCardStep
  onAnswer?: (answer: string) => void
  busy?: boolean
}) {
  const cols = { gridTemplateColumns: `repeat(${compare.products.length}, minmax(0, 1fr))` }
  const photos = compare.products.some((p) => p.photo)
  const faded = (id: string) => step.done && compare.products.find((p) => p.id === id)?.name !== step.answer
  return (
    <div className="grid gap-x-2.5 gap-y-1" style={cols}>
      {compare.products.map((p) => (
        <div key={p.id} className={cn('flex flex-col gap-1.5', faded(p.id) && 'opacity-60')}>
          {photos &&
            (p.photo ? (
              <img src={p.photo} alt="" className="aspect-square w-full rounded-[8px] bg-muted object-cover" />
            ) : (
              <span className="aspect-square w-full rounded-[8px] bg-muted" />
            ))}
          <span className="line-clamp-2 text-[12px] font-medium leading-snug text-foreground">{p.name}</span>
        </div>
      ))}
      {compare.rows.map((row, r) => (
        <div key={row} className="contents">
          <span className="col-span-full mt-1.5 font-mono text-[10px] tracking-[0.05em] text-muted-foreground uppercase">
            {row}
          </span>
          {compare.products.map((p) => (
            <span key={p.id} className={cn('text-[12px] leading-snug text-foreground', faded(p.id) && 'opacity-60')}>
              {p.cells[r]}
            </span>
          ))}
        </div>
      ))}
      {compare.products.map((p) => {
        const picked = step.done && !faded(p.id)
        return (
          <button
            key={p.id}
            type="button"
            aria-label={`${compare.pick}: ${p.name}`}
            disabled={step.done || busy || !onAnswer}
            onClick={() => onAnswer?.(p.id)}
            className={cn(
              'mt-2 rounded-full px-2 py-1 text-[12px] font-medium transition-colors',
              picked || !step.done
                ? 'bg-primary text-primary-foreground enabled:hover:bg-primary/90'
                : 'text-foreground opacity-60 shadow-[inset_0_0_0_1px] shadow-border',
            )}
          >
            {picked ? '✓' : compare.pick}
          </button>
        )
      })}
    </div>
  )
}

function TypeIn({
  step,
  onAnswer,
  busy,
}: {
  step: ArtifactCardStep
  onAnswer?: (answer: string) => void
  busy?: boolean
}) {
  const [value, setValue] = useState('')
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onAnswer?.(value.trim())
      }}
    >
      <Input
        aria-label={step.text}
        type={
          step.input === 'email'
            ? 'email'
            : step.input === 'date'
              ? 'date'
              : step.input === 'number'
                ? 'number'
                : 'text'
        }
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={busy || !onAnswer}
        className="h-8"
      />
      <Button type="submit" size="sm" disabled={busy || !onAnswer || !value.trim()}>
        Send
      </Button>
    </form>
  )
}
