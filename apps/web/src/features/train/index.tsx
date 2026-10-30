import { approveLearningBody, type Learning } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useRouter, useSearch } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  BookOpen,
  ChevronDown,
  CircleHelp,
  GraduationCap,
  MessageSquareText,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { PageHeader } from '@/components/layout/page-header'
import { Rich } from '@/components/rich-text'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { SettingsKnowledge } from '@/features/settings/knowledge'
import { SettingsPlaybooks } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import {
  approveLearning,
  knowledgeQuery,
  learnedSkillsQuery,
  learningRoundQuery,
  learningsQuery,
  playbooksQuery,
  rejectLearning,
  runLearning,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Personality, ShopBasics } from './ai-profile'
import { Playground } from './playground'
import { Practice } from './practice'
import { QualityCard } from './quality-card'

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
  gap: {
    label: 'Question',
    plural: 'Questions',
    icon: CircleHelp,
    hint: 'Customers ask this; nobody has answered',
    approve: 'Save answer',
    save: 'Save answer',
  },
} as const
type Kind = keyof typeof KIND

export const TRAIN_TABS = ['suggestions', 'skills', 'knowledge', 'personality'] as const
export type TrainTab = (typeof TRAIN_TABS)[number]

/**
 * Everything that shapes the AI, in one place: what it suggests from your chats, the skills it follows and
 * the knowledge it answers from. Learned items sit with the rest, marked as learned.
 */
export function Train() {
  const { tab = 'suggestions' } = useSearch({ from: '/_authenticated/train/' })
  const canEdit = useAbility().can('update', 'Workspace')
  const [trying, setTrying] = useState(false)
  const [practising, setPractising] = useState(false)
  const { data: pending = [] } = useQuery(learningsQuery('proposed'))
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const tabs: { id: TrainTab; label: string; count: number }[] = [
    { id: 'suggestions', label: 'Suggestions', count: pending.length },
    { id: 'skills', label: 'Skills', count: playbooks.length },
    { id: 'knowledge', label: 'Knowledge', count: knowledge.length },
    { id: 'personality', label: 'Personality', count: 0 },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Train"
        description="What your AI knows, how it handles things, and what it picked up from your chats."
        className="md:pb-2"
        actions={
          canEdit && (
            <>
              <Button variant="outline" size="sm" onClick={() => setPractising(true)}>
                <Users data-icon="inline-start" />
                Practice chats
              </Button>
              <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
                <MessageSquareText data-icon="inline-start" />
                Try it
              </Button>
            </>
          )
        }
      />
      {canEdit && <Playground open={trying} onOpenChange={setTrying} />}
      {canEdit && <Practice open={practising} onOpenChange={setPractising} />}
      <nav className="flex shrink-0 gap-5 border-b px-4 md:px-7">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to="/train"
            search={{ tab: t.id }}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              tab === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {t.count > 0 && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-[11px] tabular-nums',
                  t.id === 'suggestions' ? 'bg-ai-soft text-ai' : 'bg-muted text-muted-foreground',
                )}
              >
                {t.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="px-4 pt-6 pb-12 md:px-7">
        {tab === 'suggestions' && <SuggestionsTab />}
        {tab === 'skills' && (
          <div className="max-w-5xl">
            <SettingsPlaybooks />
          </div>
        )}
        {tab === 'knowledge' && (
          <div className="flex max-w-5xl flex-col gap-6">
            <ShopBasics />
            <SettingsKnowledge />
          </div>
        )}
        {tab === 'personality' && <Personality />}
      </div>
    </div>
  )
}

type SuggestionView = 'proposed' | 'approved' | 'rejected'

/**
 * Skills, knowledge and unanswered questions the AI suggests from your chats: the ones to review, and the ones
 * already approved (with where they went) or rejected.
 */
function SuggestionsTab() {
  const [view, setView] = useState<SuggestionView>('proposed')
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const { data: pending = [], isPending } = useQuery(learningsQuery('proposed'))
  const { data: decided = [] } = useQuery(learningsQuery('decided'))
  const { data: learned = [] } = useQuery(learnedSkillsQuery)
  const approved = decided.filter((d) => d.status === 'approved')
  const rejected = decided.filter((d) => d.status === 'rejected')
  const byKind = <T extends { kind: Kind }>(items: T[]) =>
    kind === 'all' ? items : items.filter((i) => i.kind === kind)
  const list = byKind(view === 'approved' ? approved : rejected)
  const shown = byKind(pending)
  const inView = view === 'proposed' ? pending : view === 'approved' ? approved : rejected
  const kinds = (Object.keys(KIND) as Kind[]).filter((k) => inView.some((i) => i.kind === k))

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <QualityCard />
      <LearningRound />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewTabs
          label="Suggestions"
          value={view}
          onChange={(v) => {
            setView(v)
            setKind('all')
          }}
          tabs={[
            { value: 'proposed', label: 'To review', count: pending.length, highlight: true },
            { value: 'approved', label: 'Approved', count: approved.length },
            { value: 'rejected', label: 'Rejected', count: rejected.length },
          ]}
        />
        {/* Only worth filtering when there's more than one kind. */}
        {kinds.length > 1 && (
          <div className="flex gap-1">
            {(['all', ...kinds] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors',
                  kind === k ? 'bg-ai-soft text-ai' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {k === 'all' ? 'All' : KIND[k].plural}
                <span className="tabular-nums opacity-70">
                  {k === 'all' ? inView.length : inView.filter((i) => i.kind === k).length}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {view === 'proposed' && isPending && <Skeleton className="h-40 rounded-[12px]" />}
      {view === 'proposed' &&
        !isPending &&
        (shown.length ? (
          shown.map((item) => <Suggestion key={item.id} item={item} />)
        ) : (
          <Empty title="Nothing to review">
            Each evening the AI reads the day’s chats. What it learns shows up here.
          </Empty>
        ))}
      {view !== 'proposed' &&
        (list.length ? (
          <div className="flex flex-col divide-y rounded-[12px] border">
            {list.map((d) => {
              const Icon = KIND[d.kind].icon
              const skill = learned.find((s) => s.id === d.playbookId)
              const goesTo = d.playbookId ? 'skills' : d.knowledgeSourceId ? 'knowledge' : null
              return (
                <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium text-foreground">{d.title}</span>
                    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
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
                  </div>
                  {view === 'approved' &&
                    (goesTo ? (
                      <Link
                        to="/train"
                        search={{ tab: goesTo }}
                        className="shrink-0 text-xs font-medium text-primary hover:underline"
                      >
                        Open {goesTo === 'skills' ? 'skill' : 'knowledge'} →
                      </Link>
                    ) : (
                      <span className="shrink-0 text-xs text-faint-foreground">Deleted since</span>
                    ))}
                </div>
              )
            })}
          </div>
        ) : (
          <Empty title={view === 'approved' ? 'Nothing approved yet' : 'Nothing rejected'}>
            {view === 'approved'
              ? 'Approved suggestions become skills or knowledge the AI uses.'
              : 'Suggestions you reject show up here.'}
          </Empty>
        ))}
    </div>
  )
}

function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
        <GraduationCap className="size-5" />
      </span>
      <span className="font-medium text-foreground">{title}</span>
      <span className="max-w-96 text-pretty text-muted-foreground">{children}</span>
    </div>
  )
}

/** The evening learning round: when it last ran, a button to run it now, and what it found, folded away. */
function LearningRound() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const canRun = useAbility().can('update', 'Workspace')
  const { data: round } = useQuery(learningRoundQuery)
  const run = useMutation({
    mutationFn: runLearning,
    onSuccess: ({ suggested }) => {
      toast.success(
        suggested ? `${suggested} new ${suggested === 1 ? 'suggestion' : 'suggestions'}` : 'Nothing new to learn today',
      )
      void queryClient.invalidateQueries({ queryKey: ['learning'] })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Collapsible className="rounded-[12px] border bg-muted/30">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <Sparkles className="size-4 shrink-0 text-ai" />
        <span className="min-w-0 flex-1 text-muted-foreground">
          The AI reads your chats every evening
          {round && ` · last ${formatDistanceToNowStrict(new Date(round.createdAt), { addSuffix: true })}`}
        </span>
        {round?.summary && (
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-foreground hover:underline">
            What it found
            <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
        )}
        {canRun && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 bg-background"
            disabled={run.isPending}
            onClick={() => run.mutate()}
          >
            {run.isPending && <Spinner data-icon="inline-start" />}
            {run.isPending ? 'Reading…' : 'Run now'}
          </Button>
        )}
      </div>
      {round?.summary && (
        <CollapsibleContent className="border-t px-4 py-3 text-pretty text-foreground">
          <Rich text={round.summary} onLink={(href) => void router.history.push(href)} />
        </CollapsibleContent>
      )}
    </Collapsible>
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
      toast.success(asSkill ? 'Skill learned. The AI follows it from now on.' : 'Added to the AI’s knowledge')
      refresh()
    },
  })
  const reject = useMutation({ mutationFn: () => rejectLearning(item.id), onSuccess: refresh })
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
  const rejectButton = (
    <Button type="button" variant="ghost" size="sm" disabled={reject.isPending} onClick={() => reject.mutate()}>
      {item.kind === 'gap' ? 'Not needed' : 'Reject'}
    </Button>
  )

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="group/card rounded-[12px] border transition-shadow data-[state=open]:shadow-[0_1px_3px_oklch(0_0_0/0.06)]"
    >
      <CollapsibleTrigger className="flex w-full items-start gap-3 rounded-[12px] p-3.5 text-start hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-ai-soft text-ai">
          <meta.icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="line-clamp-1 font-medium text-foreground group-data-[state=open]/card:line-clamp-none">
              {item.kind === 'gap' ? item.content : item.title}
            </span>
            <Badge variant="ai" className="shrink-0">
              {meta.label}
            </Badge>
            {item.kind === 'gap' && item.count > 1 && (
              <Badge variant="muted" className="shrink-0">
                Asked {item.count}×
              </Badge>
            )}
          </span>
          <span className="line-clamp-1 text-xs text-muted-foreground group-data-[state=open]/card:line-clamp-none">
            {item.reason}
          </span>
        </span>
        <ChevronDown className="mt-2 size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/card:rotate-180" />
      </CollapsibleTrigger>

      <CollapsibleContent className="CollapsibleContent">
        <div className="flex flex-col gap-3 px-3.5 pb-3.5 md:ps-14.5">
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
                <form.FormError error={approve.error} />
                {canDecide && (
                  <div className="flex gap-2">
                    <form.SubmitButton size="sm">
                      {item.kind === 'gap' && asSkill ? 'Save as skill' : meta.save}
                    </form.SubmitButton>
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
                <Rich text={item.content} onLink={(href) => void router.history.push(href)} />
              </div>
              <form.FormError error={approve.error} />
              {canDecide && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={approve.isPending} onClick={() => void form.handleSubmit()}>
                    {approve.isPending && <Spinner data-icon="inline-start" />}
                    {meta.approve}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                  {rejectButton}
                </div>
              )}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
