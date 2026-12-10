import { chatIssueLabel, PRACTICE_PERSONAS, type PracticePersonaId, type PracticeResult } from '@harbor/shared'
import { useMutation } from '@tanstack/react-query'
import { ChevronDown, Plus, UserRoundCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { runPractice } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SaveAsTest } from './save-as-test'

const SCORE_TONE = (score: number) =>
  score >= 4
    ? 'bg-success/15 text-success-foreground'
    : score === 3
      ? 'bg-warning/15 text-warning-foreground'
      : 'bg-destructive/10 text-destructive'

/**
 * New test: pick a kind of customer, an AI plays them against the sales AI (nothing is sent), and a judge grades the
 * chat against the shop's products and policies. The chat opens when it ends; one that went well is saved as a test.
 */
export function NewTestMenu() {
  const [results, setResults] = useState<Partial<Record<PracticePersonaId, PracticeResult>>>({})
  const [viewing, setViewing] = useState<PracticePersonaId | null>(null)
  const [last, setLast] = useState<PracticePersonaId | null>(null)
  const run = useMutation({
    mutationFn: runPractice,
    onSuccess: (result) => {
      setResults((prev) => ({ ...prev, [result.persona]: result }))
      setLast(result.persona)
      setViewing(result.persona)
    },
    onError: (err) => toast.error(err.message),
  })
  const shown = viewing ? results[viewing] : undefined
  const persona = PRACTICE_PERSONAS.find((p) => p.id === viewing)
  const lastResult = last ? results[last] : undefined

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={run.isPending}>
            {run.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
            {run.isPending ? 'Chatting…' : 'New test'}
            {!run.isPending && <ChevronDown data-icon="inline-end" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            An AI plays the customer
          </DropdownMenuLabel>
          {PRACTICE_PERSONAS.map((p) => (
            <DropdownMenuItem key={p.id} title={p.note} onSelect={() => run.mutate(p.id)}>
              {p.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {last && lastResult && !run.isPending && (
        <button
          type="button"
          onClick={() => setViewing(last)}
          className={cn(
            'rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
            SCORE_TONE(lastResult.verdict.score),
          )}
        >
          {PRACTICE_PERSONAS.find((p) => p.id === last)?.label} · {lastResult.verdict.score}/5
        </button>
      )}

      <Sheet open={shown !== undefined} onOpenChange={(o) => !o && setViewing(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b px-4 py-3.5">
            <SheetTitle>{persona?.label}</SheetTitle>
            <SheetDescription>{shown && `Scored ${shown.verdict.score}/5`}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {shown && (
              <div className="flex flex-col gap-4 text-[13px]">
                <div className="flex flex-col gap-2 rounded-xl border p-3.5">
                  <p className="text-foreground">{shown.verdict.summary}</p>
                  {shown.verdict.issues.length > 0 && (
                    <ul className="flex flex-col gap-1">
                      {shown.verdict.issues.map((i) => (
                        <li key={`${i.reply}-${i.problem}`} className="text-destructive">
                          {chatIssueLabel[i.kind]} (reply {i.reply}): {i.problem}
                        </li>
                      ))}
                    </ul>
                  )}
                  {shown.verdict.good.length > 0 && (
                    <ul className="flex flex-col gap-1 text-muted-foreground">
                      {shown.verdict.good.map((g) => (
                        <li key={g}>✓ {g}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex flex-col gap-2.5">
                  {shown.turns.map((t, i) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: turns keep their order
                      key={i}
                      className={cn(
                        'flex max-w-[85%] flex-col gap-1',
                        t.from === 'ai' ? 'items-end self-end' : 'self-start',
                      )}
                    >
                      <Bubble align={t.from === 'ai' ? 'end' : 'start'} variant={t.from === 'ai' ? 'default' : 'muted'}>
                        <BubbleContent className="whitespace-pre-line">{t.text}</BubbleContent>
                      </Bubble>
                      {t.handedOver && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <UserRoundCheck className="size-3" />
                          Handed to a person
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          {shown && (
            <div className="flex justify-end border-t px-4 py-2.5">
              <SaveAsTest
                turns={shown.turns.map((t) => ({ role: t.from === 'ai' ? 'assistant' : 'user', content: t.text }))}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}
