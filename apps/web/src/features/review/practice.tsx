import { chatIssueLabel, PRACTICE_PERSONAS, type PracticePersonaId, type PracticeResult } from '@harbor/shared'
import { useMutation } from '@tanstack/react-query'
import { LoaderCircle, Play, UserRoundCheck } from 'lucide-react'
import { useState } from 'react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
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
 * Practice chats, beside the saved tests: pick a kind of customer, an AI plays them against your sales AI (nothing is
 * sent), and a judge grades the chat against your products and policies. One that went well can be kept as a test.
 */
export function Practice() {
  const [results, setResults] = useState<Partial<Record<PracticePersonaId, PracticeResult>>>({})
  const [viewing, setViewing] = useState<PracticePersonaId | null>(null)
  const run = useMutation({
    mutationFn: runPractice,
    onSuccess: (result) => setResults((prev) => ({ ...prev, [result.persona]: result })),
  })
  const shown = viewing ? results[viewing] : undefined
  const persona = PRACTICE_PERSONAS.find((p) => p.id === viewing)

  return (
    <section aria-labelledby="practice" className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2 id="practice" className="font-semibold text-foreground">
          Practice chats
        </h2>
        <p className="text-muted-foreground">
          An AI plays a kind of customer. Nothing is sent; each takes about a minute.
        </p>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {PRACTICE_PERSONAS.map((p) => {
          const result = results[p.id]
          const running = run.isPending && run.variables === p.id
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-xl border px-3.5 py-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium text-foreground">{p.label}</span>
                <span className="truncate text-[13px] text-muted-foreground">{p.note}</span>
              </span>
              {result && (
                <button
                  type="button"
                  onClick={() => setViewing(p.id)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums',
                    SCORE_TONE(result.verdict.score),
                  )}
                >
                  {result.verdict.score}/5
                </button>
              )}
              <Button
                size="sm"
                variant={result ? 'ghost' : 'outline'}
                disabled={run.isPending}
                onClick={() => run.mutate(p.id, { onSuccess: () => setViewing(p.id) })}
                aria-label={`Run ${p.label}`}
              >
                {running ? <LoaderCircle className="animate-spin" /> : <Play />}
                {running ? 'Chatting…' : result ? 'Again' : 'Run'}
              </Button>
            </li>
          )
        })}
        {run.error && <p className="text-[13px] text-destructive">{run.error.message}</p>}
      </ul>

      <Sheet open={shown !== undefined} onOpenChange={(o) => !o && setViewing(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b px-4 py-3.5">
            <SheetTitle>{persona?.label}</SheetTitle>
            <SheetDescription>
              {shown && `Scored ${shown.verdict.score}/5 against your products and policies.`}
            </SheetDescription>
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
    </section>
  )
}
