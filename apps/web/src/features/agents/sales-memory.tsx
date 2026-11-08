import { approveLearningBody, type Learning, type LearningTrial } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { diffWordsWithSpace } from 'diff'
import { BookOpen, ChevronDown, CircleHelp, PowerOff, Workflow } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { Rich } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import {
  approveLearning,
  knowledgeQuery,
  knowledgeSourceQuery,
  learnedSkillsQuery,
  learningRoundQuery,
  learningsQuery,
  playbooksQuery,
  rejectLearning,
  runLearning,
  tryLearning,
} from '@/lib/api'
import { cn } from '@/lib/utils'

const KIND = {
  skill: {
    label: 'Skill',
    plural: 'Skills',
    icon: Workflow,
    hint: 'Steps the AI follows',
    approve: 'Approve as skill',
    save: 'Save as skill',
  },
  knowledge: {
    label: 'Knowledge',
    plural: 'Knowledge',
    icon: BookOpen,
    hint: 'A fact the AI knows',
    approve: 'Add to knowledge',
    save: 'Save to knowledge',
  },
  retire: {
    label: 'Turn off skill',
    plural: 'Skills to turn off',
    icon: PowerOff,
    hint: 'Switches the skill off; you can turn it back on in Skills',
    approve: 'Turn off',
    save: 'Turn off',
  },
  gap: {
    label: 'Question',
    plural: 'Questions',
    icon: CircleHelp,
    hint: 'Customers ask this; nobody has answered',
    approve: 'Save answer',
    save: 'Save answer',
  },
} as const

/**
 * An agent's memory: what it picked up from your chats, waiting for your OK; what it remembers (approved, now a
 * skill or knowledge); and, folded away, what you dismissed.
 */
export function SalesMemory() {
  const [showDismissed, setShowDismissed] = useState(false)
  const { data: pending = [], isPending } = useQuery(learningsQuery('proposed'))
  const { data: decided = [] } = useQuery(learningsQuery('decided'))
  const { data: learned = [] } = useQuery(learnedSkillsQuery)
  const approved = decided.filter((d) => d.status === 'approved')
  const rejected = decided.filter((d) => d.status === 'rejected')

  return (
    <div className="flex max-w-4xl flex-col gap-7">
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h3 className="font-semibold text-foreground">
            Waiting for your OK
            {pending.length > 0 && <span className="ms-1.5 text-muted-foreground tabular-nums">{pending.length}</span>}
          </h3>
          <NightlyRun />
        </div>
        {isPending ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : pending.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {pending.map((item) => (
              <Suggestion key={item.id} item={item} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
            Nothing to review. It reads your chats each week; what it picks up shows here.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2.5">
        <h3 className="font-semibold text-foreground">
          Remembers
          {approved.length > 0 && <span className="ms-1.5 text-muted-foreground tabular-nums">{approved.length}</span>}
        </h3>
        {approved.length ? (
          <DecidedList items={approved} learned={learned} />
        ) : (
          <p className="text-muted-foreground">Nothing yet. What you approve becomes a skill or knowledge it uses.</p>
        )}
      </section>

      {rejected.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => setShowDismissed((v) => !v)}
            className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Dismissed ({rejected.length})
            <ChevronDown className={cn('size-3.5 transition-transform', showDismissed && 'rotate-180')} />
          </button>
          {showDismissed && <DecidedList items={rejected} learned={learned} />}
        </section>
      )}
    </div>
  )
}

function DecidedList({ items, learned }: { items: Learning[]; learned: { id: string; uses: number }[] }) {
  return (
    <ul className="flex flex-col divide-y rounded-xl border">
      {items.map((d) => {
        const skill = learned.find((s) => s.id === d.playbookId)
        const goesTo = d.playbookId ? 'skills' : d.knowledgeSourceId ? 'knowledge' : null
        return (
          <li key={d.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate font-medium text-foreground">{d.title}</span>
              <span className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
                <span>{KIND[d.kind].label}</span>
                <span>· {formatDistanceToNowStrict(new Date(d.createdAt), { addSuffix: true })}</span>
                {skill && (
                  <span className="tabular-nums">
                    · used {skill.uses} {skill.uses === 1 ? 'time' : 'times'}
                  </span>
                )}
                {d.conversationIds[0] && (
                  <Link
                    to="/inbox/$conversationId"
                    params={{ conversationId: d.conversationIds[0] }}
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    from a chat
                  </Link>
                )}
              </span>
              {d.outcome && (
                <span className="text-xs text-muted-foreground">
                  <span className={cn('font-medium', d.outcome === 'helped' ? 'text-success' : 'text-foreground')}>
                    {d.outcome === 'helped' ? 'Helped' : 'Not yet'}:
                  </span>{' '}
                  {d.outcomeNote}
                </span>
              )}
            </div>
            {d.status === 'approved' &&
              (goesTo ? (
                <Link
                  to="/agents"
                  search={{ tab: goesTo }}
                  className="shrink-0 text-xs font-medium text-primary hover:underline"
                >
                  Open →
                </Link>
              ) : (
                <span className="shrink-0 text-xs text-faint-foreground">Deleted since</span>
              ))}
          </li>
        )
      })}
    </ul>
  )
}

/** One quiet line: when it last read the chats, and a way to run it now. */
function NightlyRun() {
  const queryClient = useQueryClient()
  const canRun = useAbility().can('update', 'Workspace')
  const { data: round } = useQuery(learningRoundQuery)
  const run = useMutation({
    mutationFn: runLearning,
    onSuccess: ({ suggested }) => {
      toast.success(suggested ? `${suggested} new to review` : 'Nothing new to learn')
      void queryClient.invalidateQueries({ queryKey: ['learning'] })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>
        {round
          ? `Read your chats ${formatDistanceToNowStrict(new Date(round.createdAt), { addSuffix: true })}`
          : 'Reads your chats each week'}
      </span>
      {canRun && (
        <Button variant="ghost" size="sm" className="h-7 px-2" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending && <Spinner data-icon="inline-start" />}
          {run.isPending ? 'Reading…' : 'Run now'}
        </Button>
      )}
    </div>
  )
}

const suggestionForm = approveLearningBody.extend({ trigger: z.string() })

/**
 * One suggestion, shown as it would be used. Approve as is, or edit first. An unanswered question always shows
 * its answer box, since answering is the point.
 */
function Suggestion({ item }: { item: Learning }) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const canDecide = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState(item.kind === 'gap')
  const [open, setOpen] = useState(false)
  // A question about the customer's own order ("my order", "my parcel") usually needs steps, not one fixed answer.
  const [answerAs, setAnswerAs] = useState<'knowledge' | 'skill'>(
    item.kind === 'gap' && /\bmy\b/i.test(item.content) ? 'skill' : 'knowledge',
  )
  const asSkill = item.kind === 'skill' || (item.kind === 'gap' && answerAs === 'skill')
  const meta = KIND[item.kind]
  // A change to a skill or knowledge the shop has, shown against what it says now.
  const changes =
    item.kind !== 'retire' && item.status === 'proposed' && Boolean(item.playbookId || item.knowledgeSourceId)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['learning'] })
    void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
    void queryClient.invalidateQueries({ queryKey: knowledgeQuery.queryKey })
  }
  const approve = useMutation({
    mutationFn: (body: z.infer<typeof suggestionForm>) =>
      approveLearning(item.id, {
        ...body,
        trigger: asSkill ? body.trigger : undefined,
        saveAs: item.kind === 'gap' ? answerAs : undefined,
      }),
    onSuccess: () => {
      toast.success(
        item.kind === 'retire'
          ? 'Skill turned off. Turn it back on in Skills.'
          : asSkill
            ? 'Skill learned. The AI follows it from now on.'
            : 'Added to the AI’s knowledge',
      )
      refresh()
    },
  })
  const reject = useMutation({ mutationFn: () => rejectLearning(item.id), onSuccess: refresh })
  // "Try it": the suggestion's chats replayed with what the form says now, before anything is saved.
  const trial = useMutation({
    mutationFn: () => {
      const v = form.state.values
      return tryLearning(item.id, {
        title: v.title.trim() || item.title,
        trigger: asSkill ? v.trigger : undefined,
        content: v.content,
        saveAs: item.kind === 'gap' ? answerAs : undefined,
      })
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    // An unanswered question is approved with the team's answer; the question becomes the title.
    defaultValues: {
      title: item.kind === 'gap' ? item.content.slice(0, 120) : item.title,
      trigger: item.trigger ?? (item.kind === 'gap' ? `The customer asks: “${item.content.slice(0, 200)}”` : ''),
      content: item.kind === 'gap' ? '' : item.content,
    },
    validators: { onSubmit: suggestionForm },
    onSubmit: ({ value }) => approve.mutateAsync(value),
  })
  const tryButton = item.conversationIds.length > 0 && (
    <form.Subscribe selector={(f) => f.values.content.trim().length >= 3}>
      {(ready) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!ready || trial.isPending}
          onClick={() => trial.mutate()}
        >
          {trial.isPending && <Spinner data-icon="inline-start" />}
          {trial.isPending ? 'Trying…' : 'Try it'}
        </Button>
      )}
    </form.Subscribe>
  )
  const rejectButton = (
    <Button type="button" variant="ghost" size="sm" disabled={reject.isPending} onClick={() => reject.mutate()}>
      {item.kind === 'gap' ? 'Not needed' : 'Dismiss'}
    </Button>
  )

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <li className="group/card">
        <div className="flex items-start gap-3 px-4 py-3">
          <CollapsibleTrigger className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="flex min-w-0 items-center gap-2">
              <span className="line-clamp-1 font-medium text-foreground group-data-[state=open]/card:line-clamp-none">
                {item.kind === 'gap' ? item.content : item.title}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {changes ? `Change to ${meta.label.toLowerCase()}` : meta.label}
                {item.count > 1 && (item.kind === 'gap' ? ` · asked ${item.count}×` : ` · ${item.count} chats`)}
              </span>
            </span>
            <span className="line-clamp-1 text-xs text-muted-foreground group-data-[state=open]/card:line-clamp-none">
              {item.reason}
            </span>
          </CollapsibleTrigger>
          {canDecide && !open && (
            <div className="flex shrink-0 items-center gap-1">
              {item.kind === 'gap' ? (
                <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                  Answer
                </Button>
              ) : (
                <>
                  {rejectButton}
                  <Button size="sm" disabled={approve.isPending} onClick={() => void form.handleSubmit()}>
                    {approve.isPending && <Spinner data-icon="inline-start" />}
                    Approve
                  </Button>
                </>
              )}
            </div>
          )}
        </div>

        <CollapsibleContent className="CollapsibleContent">
          <div className="flex flex-col gap-3 px-4 pb-4">
            <span className="flex flex-wrap gap-x-2 text-xs text-faint-foreground">
              {meta.hint}
              {item.conversationIds.length > 0 && <span>· from</span>}
              {item.conversationIds.slice(0, 3).map((id, i) => (
                <Link
                  key={id}
                  to="/inbox/$conversationId"
                  params={{ conversationId: id }}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  chat {i + 1}
                </Link>
              ))}
            </span>
            {editing ? (
              <form.AppForm>
                <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3">
                  {item.kind === 'gap' && (
                    <div className="rounded-[10px] bg-muted/40 px-3.5 py-3 text-foreground">
                      <span className="text-muted-foreground">Customers ask: </span>“{item.content}”
                    </div>
                  )}
                  {item.kind === 'gap' && (
                    <ViewTabs
                      label="How should the AI answer?"
                      value={answerAs}
                      onChange={setAnswerAs}
                      className="self-start"
                      tabs={[
                        { value: 'knowledge', label: 'Same answer for everyone' },
                        { value: 'skill', label: 'Depends on their order' },
                      ]}
                    />
                  )}
                  <FieldGroup className="gap-3">
                    {item.kind !== 'gap' && (
                      <form.AppField name="title">
                        {(field) => <field.TextField label="Name" disabled={!canDecide} />}
                      </form.AppField>
                    )}
                    {asSkill && (
                      <form.AppField name="trigger">
                        {(field) => <field.TextField label="When it applies" disabled={!canDecide} />}
                      </form.AppField>
                    )}
                    <form.AppField name="content">
                      {(field) => (
                        <field.MarkdownField
                          label={asSkill ? 'Steps' : item.kind === 'gap' ? 'Your answer' : 'What the AI should know'}
                          minRows={asSkill ? 5 : 3}
                          disabled={!canDecide}
                          placeholder={
                            item.kind !== 'gap'
                              ? undefined
                              : asSkill
                                ? '1. Look up their order\n2. If it’s still to confirm, say the team confirms within 2 hours\n3. If it’s confirmed, say when it ships'
                                : 'e.g. Yes, we deliver to Pokhara in 2–3 days for NPR 250.'
                          }
                        />
                      )}
                    </form.AppField>
                  </FieldGroup>
                  {trial.data && <TrialResults trial={trial.data} />}
                  <form.FormError error={approve.error} />
                  {canDecide && (
                    <div className="flex gap-2">
                      <form.SubmitButton size="sm">
                        {item.kind === 'gap' && asSkill ? 'Save as skill' : meta.save}
                      </form.SubmitButton>
                      {tryButton}
                      {item.kind === 'gap' ? (
                        rejectButton
                      ) : (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  )}
                </form>
              </form.AppForm>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2 rounded-[10px] bg-muted/40 px-3.5 py-3 text-foreground">
                  {item.kind === 'skill' && item.trigger && (
                    <p>
                      <span className="text-muted-foreground">When </span>
                      {item.trigger}
                    </p>
                  )}
                  {changes ? (
                    open && <ChangeView item={item} />
                  ) : (
                    <Rich text={item.content} onLink={(href) => void router.history.push(href)} />
                  )}
                </div>
                {trial.data && <TrialResults trial={trial.data} />}
                <form.FormError error={approve.error} />
                {canDecide && (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={approve.isPending} onClick={() => void form.handleSubmit()}>
                      {approve.isPending && <Spinner data-icon="inline-start" />}
                      {changes ? 'Approve change' : meta.approve}
                    </Button>
                    {item.kind !== 'retire' && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                          Edit
                        </Button>
                        {tryButton}
                      </>
                    )}
                    {rejectButton}
                  </div>
                )}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </li>
    </Collapsible>
  )
}

/** The suggested change against what the skill or knowledge says now: removed words in red, added in green. */
function ChangeView({ item }: { item: Learning }) {
  const { data: skills } = useQuery({ ...playbooksQuery, enabled: Boolean(item.playbookId) })
  const { data: source } = useQuery({
    ...knowledgeSourceQuery(item.knowledgeSourceId ?? ''),
    enabled: Boolean(item.knowledgeSourceId),
  })
  const now = item.playbookId ? skills?.find((p) => p.id === item.playbookId)?.instructions : source?.content
  if (now === undefined) return <Skeleton className="h-16 rounded-md" />
  return (
    <p className="whitespace-pre-wrap">
      {diffWordsWithSpace(now, item.content).map((part, i) =>
        part.removed ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <del key={i} className="rounded-sm bg-destructive/10 text-destructive line-through decoration-destructive/60">
            {part.value}
          </del>
        ) : part.added ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <ins key={i} className="rounded-sm bg-success/15 text-success no-underline">
            {part.value}
          </ins>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <span key={i}>{part.value}</span>
        ),
      )}
    </p>
  )
}

/** Each chat the suggestion came from: what the customer said, what the AI said then, and what it would say now. */
function TrialResults({ trial }: { trial: LearningTrial }) {
  if (trial.chats.length === 0)
    return <p className="text-xs text-muted-foreground">Those chats have no customer message to try it on.</p>
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">Replayed with today’s orders and stock.</p>
      <ul className="flex flex-col divide-y">
        {trial.chats.map((c) => (
          <li key={c.conversationId} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <p className="text-foreground">“{c.customer}”</p>
              <Link
                to="/inbox/$conversationId"
                params={{ conversationId: c.conversationId }}
                className="shrink-0 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Open chat
              </Link>
            </div>
            {c.before && (
              <p className="text-muted-foreground">
                <span className="text-xs">Then it said: </span>
                {c.before}
              </p>
            )}
            <p className="rounded-md bg-success/8 px-2.5 py-1.5 text-foreground">
              <span className="text-xs text-muted-foreground">Now it says: </span>
              {c.after || 'The reply checks would stop this answer, so a person would take over.'}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
