import {
  CUSTOMER_TOOL_GROUPS,
  type CustomerToolGroup,
  MAX_RULES_CHARS,
  type RulesDraft,
  type RulesPart,
  type RulesReading,
} from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { FileUp, X } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { IconTile } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { agentsQuery, createFromRules, readRules, readRulesFile } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * "Bring your rules" (Manifest's Studio, self-serve): the owner pastes or uploads a policy, the AI reads it into an
 * agent, and every part shows the lines it came from. Gaps come back as questions, one at a time. Nothing is made until
 * Create draft; then the agent is a draft whose tests must pass before it goes live, and the rules are kept as
 * knowledge.
 */
export function RulesPage() {
  const [reading, setReading] = useState<RulesReading | null>(null)
  return reading ? <Review reading={reading} onRead={setReading} /> : <Start onRead={setReading} />
}

/** Paste the rules or drop a file. */
function Start({ onRead }: { onRead: (r: RulesReading) => void }) {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const read = useMutation({
    mutationFn: (input: File | { title: string; text: string }) =>
      input instanceof File ? readRulesFile(input) : readRules(input),
    onSuccess: onRead,
    onError: (err) => toast.error(err.message),
  })
  const ready = text.trim().length >= 20
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader title="Bring your rules" back={{ to: '/agents/new', label: 'New agent' }} />
      <div className="m-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-12">
        <div className="flex flex-col gap-1.5 text-center">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">Paste your rules</h1>
          <p className="text-muted-foreground">
            A returns policy, a delivery note, how you take orders. It becomes an agent.
          </p>
        </div>
        {read.isPending ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border py-16 text-muted-foreground">
            <Spinner className="size-5" />
            Reading your rules…
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-2xl border bg-background p-3 shadow-xs">
            <Input
              aria-label="What it is called"
              placeholder="What is it called? e.g. Returns policy"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              className="border-0 px-1 font-medium shadow-none focus-visible:ring-0"
            />
            <Textarea
              aria-label="Your rules"
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MAX_RULES_CHARS))}
              rows={10}
              placeholder={'1. Returns within 7 days of delivery.\n2. Tags must be on.\n3. Offer an exchange first.'}
              className="resize-none border-0 p-1 shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center gap-2 border-t pt-2">
              <input
                ref={file}
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                className="hidden"
                aria-label="Upload a file"
                onChange={(e) => {
                  const picked = e.target.files?.[0]
                  if (picked) read.mutate(picked)
                  e.target.value = ''
                }}
              />
              <Button size="sm" variant="ghost" onClick={() => file.current?.click()}>
                <FileUp data-icon="inline-start" />
                Upload a PDF or text file
              </Button>
              <span className="flex-1" />
              <Button
                size="sm"
                disabled={!ready}
                onClick={() => read.mutate({ title: title.trim() || 'Your rules', text })}
              >
                Read it
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const linesLabel = (lines: number[]) =>
  lines.length === 1
    ? `line ${lines[0]}`
    : lines.length > 1 && lines.at(-1) === (lines[0] ?? 0) + lines.length - 1
      ? `lines ${lines[0]}–${lines.at(-1)}`
      : `lines ${lines.join(', ')}`

/** The document on the left with line numbers, what it became on the right; hovering a part lights up its lines. */
function Review({ reading, onRead }: { reading: RulesReading; onRead: (r: RulesReading) => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<RulesDraft>(reading.draft)
  const [lit, setLit] = useState<number[]>([])
  const [answer, setAnswer] = useState('')
  const used = new Set([...draft.steps, ...draft.handOver, ...draft.never, ...draft.facts].flatMap((p) => p.lines))
  const question = draft.questions[0]
  const customer = draft.kind === 'customer'

  // An answer is added to the rules as a line of their own and the whole is read again, so what changes still points
  // at a real line.
  const reread = useMutation({
    mutationFn: (line: string) => readRules({ title: reading.title, text: [...reading.lines, line].join('\n') }),
    onSuccess: (next) => {
      onRead(next)
      setDraft(next.draft)
      setAnswer('')
    },
    onError: (err) => toast.error(err.message),
  })
  const create = useMutation({
    mutationFn: () => {
      const { questions: _, ...rest } = draft
      return createFromRules({ ...rest, title: reading.title, lines: reading.lines })
    },
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
    onError: (err) => toast.error(err.message),
  })
  const set = <K extends keyof RulesDraft>(key: K, value: RulesDraft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const canCreate =
    draft.name.trim().length >= 2 && draft.steps.length > 0 && (!customer || draft.topics.trim().length >= 3)

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title={reading.title}
        back={{ to: '/agents/new', label: 'New agent' }}
        actions={
          <>
            <span className="text-xs text-muted-foreground max-md:hidden">Starts as a draft</span>
            <Button
              size="sm"
              disabled={!canCreate || create.isPending || reread.isPending}
              onClick={() => create.mutate()}
            >
              {create.isPending && <Spinner data-icon="inline-start" />}
              Create draft
            </Button>
          </>
        }
      />
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <ol
          aria-label="Your rules"
          className="min-h-0 overflow-y-auto border-e bg-sidebar/40 px-2 py-4 max-lg:max-h-64 max-lg:border-e-0 max-lg:border-b lg:w-[44%]"
        >
          {reading.lines.map((line, i) => {
            const n = i + 1
            return (
              <li
                key={n}
                data-line={n}
                className={cn(
                  'flex gap-3 rounded-md px-2 py-1 leading-relaxed transition-colors',
                  lit.includes(n) && 'bg-ai-soft text-foreground',
                  !used.has(n) && !lit.includes(n) && 'text-muted-foreground/70',
                )}
              >
                <span className="w-6 shrink-0 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                  {n}
                </span>
                <span className={cn(used.has(n) ? 'text-foreground' : '')}>{line}</span>
              </li>
            )
          })}
        </ol>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex max-w-2xl flex-col gap-7 px-4 py-5 md:px-6">
            <p className="text-muted-foreground">
              {[...used].length} of {reading.lines.length} lines used. Hover a part to see where it came from; faint
              lines weren’t used.
            </p>

            {question && (
              <section
                aria-label="A question"
                className="flex flex-col gap-2.5 rounded-[10px] border border-ai/30 bg-ai-soft/40 p-4"
              >
                <p className="font-medium text-foreground">{question.question}</p>
                <div className="flex gap-2">
                  <Input
                    aria-label="Your answer"
                    value={answer}
                    maxLength={300}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Your answer"
                    disabled={reread.isPending}
                  />
                  <Button
                    size="sm"
                    disabled={answer.trim().length < 2 || reread.isPending}
                    onClick={() => reread.mutate(`${question.question} ${answer.trim()}`)}
                  >
                    {reread.isPending && <Spinner data-icon="inline-start" />}
                    Answer
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={reread.isPending}
                    onClick={() => set('questions', draft.questions.slice(1))}
                  >
                    Skip
                  </Button>
                </div>
                {draft.questions.length > 1 && (
                  <span className="text-xs text-muted-foreground">{draft.questions.length - 1} more after this</span>
                )}
              </section>
            )}

            <div className="flex items-start gap-3">
              <IconTile icon={draft.icon} size="xl" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Input
                  aria-label="Name"
                  value={draft.name}
                  maxLength={40}
                  onChange={(e) => set('name', e.target.value)}
                />
                <Input
                  aria-label="What it does"
                  value={draft.job}
                  maxLength={160}
                  onChange={(e) => set('job', e.target.value)}
                />
              </div>
            </div>

            {customer && (
              <Part title="Answers when">
                <Textarea
                  aria-label="Answers when"
                  rows={2}
                  value={draft.topics}
                  maxLength={500}
                  onChange={(e) => set('topics', e.target.value)}
                />
                {draft.notFor && <p className="text-muted-foreground">Not for: {draft.notFor}</p>}
              </Part>
            )}
            <Parts title="Steps" numbered parts={draft.steps} onChange={(p) => set('steps', p)} onLight={setLit} />
            {customer && (
              <Parts
                title="Hands to you when"
                parts={draft.handOver}
                onChange={(p) => set('handOver', p)}
                onLight={setLit}
              />
            )}
            <Parts title="Never" parts={draft.never} onChange={(p) => set('never', p)} onLight={setLit} />
            {customer && (
              <Part title="What it can do" note="money always asks you">
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOMER_TOOL_GROUPS.map((g) => {
                    const on = draft.toolGroups.includes(g.id)
                    return (
                      <button
                        key={g.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          set(
                            'toolGroups',
                            on
                              ? draft.toolGroups.filter((x) => x !== g.id)
                              : [...draft.toolGroups, g.id as CustomerToolGroup],
                          )
                        }
                        className={cn(
                          'rounded-md border px-2.5 py-1 transition-colors',
                          on
                            ? 'border-foreground bg-foreground text-background'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {g.label}
                      </button>
                    )
                  })}
                </div>
              </Part>
            )}
            {draft.facts.length > 0 && (
              <Parts title="Facts it will quote" note="kept in Knowledge" parts={draft.facts} onLight={setLit} />
            )}
            {draft.tests.length > 0 && (
              <Part title="Its tests" note="they run before it goes live">
                <ul className="divide-y rounded-[10px] border">
                  {draft.tests.map((t, i) => (
                    <li key={t.customer} className="group flex items-start gap-3 px-3 py-2.5">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-foreground">“{t.customer}”</span>
                        <span className="text-muted-foreground">{t.expect}</span>
                      </span>
                      <RemoveButton
                        label={`Remove test ${i + 1}`}
                        onClick={() =>
                          set(
                            'tests',
                            draft.tests.filter((_, j) => j !== i),
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
              </Part>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-semibold text-foreground">
        {title}
        {note && <span className="font-normal text-muted-foreground"> · {note}</span>}
      </h2>
      {children}
    </section>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-accent hover:text-foreground"
    >
      <X className="size-3.5" />
    </button>
  )
}

/** A list of parts, each editable (when `onChange`) and removable, with the lines it came from. */
function Parts({
  title,
  note,
  parts,
  numbered,
  onChange,
  onLight,
}: {
  title: string
  note?: string
  parts: RulesPart[]
  numbered?: boolean
  onChange?: (next: RulesPart[]) => void
  onLight: (lines: number[]) => void
}) {
  if (!parts.length && !onChange) return null
  return (
    <Part title={title} note={note}>
      {parts.length ? (
        <ol className="divide-y rounded-[10px] border">
          {parts.map((p, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: parts are edited in place, in order
              key={i}
              onMouseEnter={() => onLight(p.lines)}
              onMouseLeave={() => onLight([])}
              onFocus={() => onLight(p.lines)}
              className="group flex items-center gap-2 px-2 py-1"
            >
              {numbered && <span className="w-4 shrink-0 text-end text-muted-foreground tabular-nums">{i + 1}</span>}
              {onChange ? (
                <input
                  aria-label={`${title} ${i + 1}`}
                  value={p.text}
                  maxLength={500}
                  onChange={(e) => onChange(parts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1.5 text-foreground outline-none focus:bg-accent/50"
                />
              ) : (
                <span className="min-w-0 flex-1 px-1.5 py-1.5 text-foreground">{p.text}</span>
              )}
              {p.lines.length > 0 ? (
                <span className="shrink-0 rounded-[5px] px-1.5 font-mono text-[10.5px] text-muted-foreground ring-1 ring-border ring-inset">
                  {linesLabel(p.lines)}
                </span>
              ) : (
                <span className="shrink-0 text-xs text-warning-foreground">not in your rules</span>
              )}
              {onChange && (
                <RemoveButton
                  label={`Remove ${title.toLowerCase()} ${i + 1}`}
                  onClick={() => onChange(parts.filter((_, j) => j !== i))}
                />
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">None in your rules.</p>
      )}
    </Part>
  )
}
