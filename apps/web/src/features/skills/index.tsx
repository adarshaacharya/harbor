import { approveLearningBody, type Learning } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { BookOpen, CircleHelp, GraduationCap, Sparkles, Workflow } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { submitWith, useAppForm } from '@/components/form'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { useAbility } from '@/hooks/use-ability'
import {
  approveLearning,
  learnedSkillsQuery,
  learningRoundQuery,
  learningsQuery,
  rejectLearning,
  runLearning,
} from '@/lib/api'

const KIND = {
  skill: { label: 'Skill', icon: Workflow, hint: 'A procedure the AI would follow' },
  knowledge: { label: 'Knowledge', icon: BookOpen, hint: 'A fact the AI would know' },
  gap: { label: 'Unanswered question', icon: CircleHelp, hint: 'Customers keep asking this' },
} as const

/** What the AI learned from the shop's chats: suggestions to approve, and the skills it uses. */
export function Skills() {
  const [tab, setTab] = useState<'proposed' | 'decided'>('proposed')
  const { data: items = [], isPending } = useQuery(learningsQuery(tab))
  const { data: skills = [] } = useQuery(learnedSkillsQuery)
  const { data: pending = [] } = useQuery(learningsQuery('proposed'))
  const uses = skills.reduce((n, s) => n + s.uses, 0)
  const orders = skills.reduce((n, s) => n + s.ledToOrder, 0)
  const stats: Stat[] = [
    { label: 'Waiting for you', value: pending.length, hint: 'Suggestions to review' },
    { label: 'Learned skills', value: skills.filter((s) => s.enabled).length, hint: 'The AI follows these' },
    { label: 'Times used', value: uses, hint: 'Chats where a skill applied' },
    { label: 'Led to an order', value: orders, hint: 'Within 3 days of a skill', phoneHint: 'Orders' },
  ]

  return (
    <div className="@container/skills flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Skills"
        description="What your AI learns from your shop’s chats: new skills, knowledge, and questions nobody has answered yet. Nothing is used until you approve it."
      />
      <StatStrip stats={stats} />
      <div className="grid gap-6 px-4 pt-5 pb-10 md:px-7 @min-[1100px]/skills:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex min-w-0 flex-col gap-3">
          <LearningRound />
          <div className="mt-2 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">Suggestions</h2>
            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
              <TabsList>
                <TabsTrigger value="proposed">To review</TabsTrigger>
                <TabsTrigger value="decided">Decided</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {isPending && <Skeleton className="h-40 rounded-[12px]" />}
          {!isPending && items.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-12 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
                <GraduationCap className="size-5" />
              </span>
              <span className="font-medium text-foreground">
                {tab === 'proposed' ? 'Nothing to review' : 'Nothing decided yet'}
              </span>
              <span className="max-w-96 text-pretty text-muted-foreground">
                Each evening the AI reads the day’s chats: your answers to its questions, how teammates handled
                handovers, and sales that took many messages. What it learns shows up here.
              </span>
            </div>
          )}
          {items.map((item) =>
            tab === 'proposed' ? <Suggestion key={item.id} item={item} /> : <Decided key={item.id} item={item} />,
          )}
        </section>
        <aside className="flex h-fit flex-col gap-3 rounded-[12px] border p-4 @min-[1100px]/skills:sticky @min-[1100px]/skills:top-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Learned skills</h2>
            <Link to="/settings/playbooks" className="text-xs font-medium text-primary hover:underline">
              Edit in Playbooks
            </Link>
          </div>
          {skills.length === 0 && (
            <p className="text-muted-foreground">Skills you approve appear here, with how often they are used.</p>
          )}
          {skills.map((s) => (
            <div key={s.id} className="flex flex-col gap-1 border-t pt-3 first-of-type:border-t-0 first-of-type:pt-0">
              <span className="flex items-center gap-2 font-medium text-foreground">
                {s.name}
                {!s.enabled && <Badge variant="muted">Off</Badge>}
              </span>
              <span className="text-xs text-muted-foreground">When {s.trigger}</span>
              <span className="text-xs text-faint-foreground tabular-nums">
                Used {s.uses} {s.uses === 1 ? 'time' : 'times'} · {s.ledToOrder} led to an order
              </span>
            </div>
          ))}
        </aside>
      </div>
    </div>
  )
}

function LearningRound() {
  const queryClient = useQueryClient()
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
    <section className="flex flex-col gap-2 rounded-[12px] border p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-ai-soft text-ai">
          <Sparkles className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold text-foreground">Learning round</span>
          <span className="text-xs text-muted-foreground">
            {round
              ? `Last run ${formatDistanceToNowStrict(new Date(round.createdAt), { addSuffix: true })}`
              : 'Runs every evening. Set the time in Autopilot rules.'}
          </span>
        </span>
        {canRun && (
          <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Spinner data-icon="inline-start" />}
            {run.isPending ? 'Reading the chats…' : 'Run now'}
          </Button>
        )}
      </div>
      {round?.summary && <p className="text-pretty text-foreground">{round.summary}</p>}
    </section>
  )
}

const suggestionForm = approveLearningBody.extend({ trigger: z.string() })

/** One suggestion: edit it if needed, then approve or reject. */
function Suggestion({ item }: { item: Learning }) {
  const queryClient = useQueryClient()
  const canDecide = useAbility().can('update', 'Workspace')
  const meta = KIND[item.kind]
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['learning'] })
  const approve = useMutation({
    mutationFn: (body: z.infer<typeof suggestionForm>) =>
      approveLearning(item.id, { ...body, trigger: item.kind === 'skill' ? body.trigger : undefined }),
    onSuccess: () => {
      toast.success(
        item.kind === 'skill' ? 'Skill learned. The AI follows it from now on.' : 'Added to the AI’s knowledge',
      )
      refresh()
    },
  })
  const reject = useMutation({ mutationFn: () => rejectLearning(item.id), onSuccess: refresh })
  const form = useAppForm({
    // An unanswered question is approved with the team's answer; the question becomes the title.
    defaultValues: {
      title: item.kind === 'gap' ? item.content.slice(0, 120) : item.title,
      trigger: item.trigger ?? '',
      content: item.kind === 'gap' ? '' : item.content,
    },
    validators: { onSubmit: suggestionForm },
    onSubmit: ({ value }) => approve.mutateAsync(value),
  })

  return (
    <article className="flex flex-col gap-3 rounded-[12px] border p-4">
      <div className="flex items-start gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-ai-soft text-ai">
          <meta.icon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{item.title}</span>
            <Badge variant="ai">{meta.label}</Badge>
            {item.kind === 'gap' && item.count > 1 && <Badge variant="muted">Asked {item.count} times</Badge>}
          </span>
          <span className="text-xs text-muted-foreground">{item.reason}</span>
        </div>
      </div>
      {item.conversationIds.length > 0 && (
        <Trace className="ps-10.5">
          {item.conversationIds.slice(0, 3).map((id, i) => (
            <Link key={id} to="/inbox/$conversationId" params={{ conversationId: id }}>
              <TraceLine>
                <TraceIcon>
                  <BookOpen />
                </TraceIcon>
                <TraceTitle>Learned from chat {i + 1}</TraceTitle>
              </TraceLine>
            </Link>
          ))}
        </Trace>
      )}
      <form.AppForm>
        <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3 md:ps-10.5">
          <FieldGroup className="gap-3">
            <form.AppField name="title">
              {(field) => <field.TextField label={item.kind === 'gap' ? 'Question' : 'Title'} disabled={!canDecide} />}
            </form.AppField>
            {item.kind === 'skill' && (
              <form.AppField name="trigger">
                {(field) => (
                  <field.TextField
                    label="When it applies"
                    disabled={!canDecide}
                    description="The AI uses the skill when a chat matches this."
                  />
                )}
              </form.AppField>
            )}
            <form.AppField name="content">
              {(field) => (
                <field.TextareaField
                  label={
                    item.kind === 'skill' ? 'Steps' : item.kind === 'gap' ? 'Your answer' : 'What the AI should know'
                  }
                  rows={item.kind === 'skill' ? 6 : 3}
                  disabled={!canDecide}
                  placeholder={item.kind === 'gap' ? 'Answer once and the AI will use it from now on' : undefined}
                />
              )}
            </form.AppField>
          </FieldGroup>
          <form.FormError error={approve.error} />
          {canDecide && (
            <div className="flex gap-2">
              <form.SubmitButton size="sm">{item.kind === 'gap' ? 'Save answer' : 'Approve'}</form.SubmitButton>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={reject.isPending}
                onClick={() => reject.mutate()}
              >
                {item.kind === 'gap' ? 'Not needed' : 'Reject'}
              </Button>
            </div>
          )}
        </form>
      </form.AppForm>
    </article>
  )
}

function Decided({ item }: { item: Learning }) {
  const meta = KIND[item.kind]
  return (
    <div className="flex items-center gap-2.5 rounded-[12px] border px-4 py-3">
      <meta.icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-foreground">{item.title}</span>
      <Badge variant={item.status === 'approved' ? 'success' : 'muted'}>
        {item.status === 'approved' ? 'Approved' : 'Rejected'}
      </Badge>
    </div>
  )
}
