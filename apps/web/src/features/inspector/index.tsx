import { chatIssueLabel, type InspectorFlag, type InspectorReport } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, FlaskConical, PenLine } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ruleFrom, useRuleOffer } from '@/features/inbox/keep-rule'
import { useAbility } from '@/hooks/use-ability'
import { createTestChat, inspectorQuery, qualitySummaryQuery, setReviewVerdict } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SuggestedFixes } from './fixes'

const pct = (right: number, all: number) => (all ? Math.round((100 * right) / all) : null)

/**
 * The Inspector (Manifest's Auditor): every chat the AI handled is checked when it goes quiet. This shows how many
 * were right, by agent and by skill; the flagged ones with what went wrong and the reply it happened in, to fix
 * (keep as a rule, keep as a test) or wave off; and what customers asked about.
 */
export function InspectorPage() {
  const [days, setDays] = useState<7 | 30>(7)
  const { data } = useQuery(inspectorQuery(days))
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Inspector"
        description="Every chat the AI handled, checked: what went wrong and how to fix it."
        actions={
          <fieldset className="flex rounded-md border-0 bg-muted p-0.5" aria-label="Period">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={cn(
                  'rounded-[5px] px-2.5 py-0.5 text-xs font-medium transition-colors',
                  days === d ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                {d} days
              </button>
            ))}
          </fieldset>
        }
      />
      {data ? <Report report={data} /> : <Skeleton className="mx-4 mt-5 h-80 rounded-xl md:mx-6" />}
    </div>
  )
}

function Report({ report: r }: { report: InspectorReport }) {
  const [open, setOpen] = useState<string | null>(null)
  const right = pct(r.right, r.checked)
  const stats: Stat[] = [
    { label: 'Chats checked', value: r.checked.toLocaleString('en'), hint: `last ${r.days} days` },
    {
      label: 'Right answers',
      value: right === null ? '–' : `${right}%`,
      aside: r.checked ? `${r.right} of ${r.checked}` : undefined,
      tone: right !== null && right < 90 ? 'danger' : undefined,
    },
    { label: 'Need a look', value: r.open, hint: r.open ? 'flagged, not looked at yet' : 'all looked at' },
    { label: 'Fixed', value: r.fixed, hint: 'marked done' },
  ]
  const selected = r.flags.find((f) => f.id === open) ?? r.flags.find((f) => !f.verdict) ?? r.flags[0]
  return (
    <div className="flex flex-col pb-12">
      <StatStrip stats={stats} className="mx-0 mt-0 rounded-none border-x-0 border-t-0 md:mx-0" />
      <SuggestedFixes days={r.days as 7 | 30} />
      {r.flags.length ? (
        <div className="grid border-b md:grid-cols-[340px_1fr]">
          <ul
            aria-label="Flagged chats"
            className="max-h-[62vh] overflow-y-auto border-e max-md:border-e-0 max-md:border-b"
          >
            {r.flags.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => setOpen(f.id)}
                  aria-current={selected?.id === f.id ? 'true' : undefined}
                  className={cn(
                    'flex w-full flex-col gap-1 border-b px-4 py-3 text-start transition-colors hover:bg-accent/40',
                    selected?.id === f.id && 'bg-muted/60 shadow-[inset_2px_0_0_var(--foreground)]',
                  )}
                >
                  <span className="line-clamp-2 text-foreground">{f.summary || 'Something looked off'}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {f.verdict ? (
                      <span className="rounded-[5px] bg-muted px-1.5">
                        {f.verdict === 'done' ? 'Fixed' : 'Not a problem'}
                      </span>
                    ) : (
                      <span className="rounded-[5px] bg-destructive/10 px-1.5 font-medium text-destructive">
                        Needs a look
                      </span>
                    )}
                    <span className="truncate">
                      {f.customer ?? 'A customer'} · {formatDistanceToNowStrict(new Date(f.at), { addSuffix: true })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected && <FlagDetail key={selected.id} flag={selected} />}
        </div>
      ) : (
        <p className="border-b px-4 py-10 text-center text-muted-foreground md:px-6">
          Nothing flagged in the last {r.days} days.
        </p>
      )}
      <div className="grid gap-8 px-4 pt-6 md:px-6 lg:grid-cols-3">
        <Bars
          title="By agent"
          empty="No chats checked yet."
          rows={r.byAgent.map((a) => ({ id: a.key, label: a.name, right: a.right, all: a.checked }))}
        />
        <Bars
          title="By skill"
          empty="No skill was used in a checked chat."
          rows={r.bySkill.map((k) => ({ id: k.id, label: k.name, right: k.right, all: k.chats }))}
        />
        <section className="flex flex-col gap-2.5">
          <h2 className="font-semibold text-foreground">What customers asked about</h2>
          {r.themes.length ? (
            <ul className="flex flex-col gap-1.5">
              {r.themes.map((t) => (
                <li key={t.title} className="flex items-center justify-between gap-3">
                  <span className="truncate text-foreground">{t.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{t.chats} chats</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Grouped each night from the day’s chats.</p>
          )}
        </section>
      </div>
    </div>
  )
}

/** Right answers out of the chats checked, as bars: one per agent or skill. */
function Bars({
  title,
  rows,
  empty,
}: {
  title: string
  rows: { id: string; label: string; right: number; all: number }[]
  empty: string
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-semibold text-foreground">{title}</h2>
      {rows.length ? (
        <ul className="flex flex-col gap-2.5">
          {rows.map((row) => {
            const p = pct(row.right, row.all) ?? 0
            return (
              <li key={row.id} className="flex flex-col gap-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-foreground">{row.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {p}% · {row.all} chats
                  </span>
                </span>
                <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn('block h-full rounded-full', p < 90 ? 'bg-destructive/70' : 'bg-success')}
                    style={{ width: `${p}%` }}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </section>
  )
}

/** One flagged chat: what went wrong in which reply, and fixing it or waving it off. */
function FlagDetail({ flag: f }: { flag: InspectorFlag }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Conversation')
  const [fixing, setFixing] = useState<string | null>(null)
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inspector'] }),
      queryClient.invalidateQueries({ queryKey: qualitySummaryQuery.queryKey }),
    ])
  const verdict = useMutation({
    mutationFn: (v: 'done' | 'wrong') => setReviewVerdict(f.id, v),
    onSuccess: async (_, v) => {
      await refresh()
      toast.success(v === 'done' ? 'Marked fixed' : 'Noted. It won’t flag this again.')
    },
    onError: (err) => toast.error(err.message),
  })
  const keepTest = useMutation({
    mutationFn: () => createTestChat({ conversationId: f.conversationId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['learning', 'tests'] })
      toast.success('Kept as a test. It runs with the others.')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex min-w-0 flex-col gap-5 overflow-y-auto px-4 py-5 md:max-h-[62vh] md:px-6">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold text-foreground">{f.summary || 'Something looked off'}</h2>
        <span className="text-xs text-muted-foreground">
          {f.customer ?? 'A customer'}
          {f.channel && ` · ${f.channel}`}
          {f.score !== null && ` · scored ${f.score} of 5`}
        </span>
        <Link
          to="/inbox/$conversationId"
          params={{ conversationId: f.conversationId }}
          className="ms-auto text-xs hover:underline"
        >
          Open chat →
        </Link>
      </div>
      {f.issues.map((issue, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: issues are fixed, in the order the check found them
        <section key={i} className="flex flex-col gap-2 rounded-[10px] border p-3.5">
          <span className="flex items-center gap-2">
            <span className="rounded-[4px] bg-destructive/10 px-1.5 font-mono text-[10.5px] tracking-[0.04em] text-destructive uppercase">
              {chatIssueLabel[issue.kind] ?? issue.kind}
            </span>
            <span className="text-xs text-muted-foreground">in AI reply {issue.reply}</span>
          </span>
          <p className="text-foreground">{issue.problem}</p>
          {issue.replyText && (
            <blockquote className="border-s-2 ps-3 whitespace-pre-wrap text-muted-foreground">
              {issue.replyText}
            </blockquote>
          )}
          {canEdit && issue.messageId && fixing !== issue.messageId && (
            <Button size="sm" variant="outline" className="self-start" onClick={() => setFixing(issue.messageId)}>
              <PenLine data-icon="inline-start" />
              Fix it
            </Button>
          )}
          {issue.messageId && fixing === issue.messageId && (
            <FixIt messageId={issue.messageId} problem={issue.problem} onDone={() => setFixing(null)} />
          )}
        </section>
      ))}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={keepTest.isPending} onClick={() => keepTest.mutate()}>
            <FlaskConical data-icon="inline-start" />
            Keep as test
          </Button>
          <span className="flex-1" />
          {f.verdict ? (
            <span className="text-xs text-muted-foreground">
              {f.verdict === 'done' ? 'Marked fixed' : 'Marked not a problem'}
            </span>
          ) : (
            <>
              <Button size="sm" variant="ghost" disabled={verdict.isPending} onClick={() => verdict.mutate('wrong')}>
                Not a problem
              </Button>
              <Button size="sm" disabled={verdict.isPending} onClick={() => verdict.mutate('done')}>
                <Check data-icon="inline-start" />
                Done
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Fix it: the owner says what the AI should have said; it becomes a rule to keep (added to the right skill, or a new
 * one), the same as correcting a reply in the inbox.
 */
function FixIt({ messageId, problem, onDone }: { messageId: string; problem: string; onDone: () => void }) {
  const [text, setText] = useState('')
  const draft = useMutation({
    mutationFn: () => ruleFrom({ text, messageId }),
    onSuccess: (rule) => {
      if (!rule) {
        toast('Saved as a correction. It reads like a fact: add it to Knowledge if it should be one.')
        onDone()
        return
      }
      useRuleOffer.getState().put(rule)
      onDone()
    },
  })
  return (
    <Field label="What should it have said?">
      <Textarea
        aria-label="What should it have said?"
        rows={3}
        value={text}
        maxLength={1000}
        placeholder={problem}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={text.trim().length < 3 || draft.isPending} onClick={() => draft.mutate()}>
          {draft.isPending && <Spinner data-icon="inline-start" />}
          Make it a rule
        </Button>
      </div>
    </Field>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}
