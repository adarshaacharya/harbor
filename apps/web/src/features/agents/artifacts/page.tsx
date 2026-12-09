import {
  type ArtifactCard,
  type ArtifactDefinition,
  type ArtifactItem,
  type ArtifactStep,
  artifactDefinition,
  artifactNeedsOrder,
  artifactNeedsProducts,
  artifactProblems,
  MAX_COMPARE_PRODUCTS,
  stepKind,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ArtifactCardView } from '@/features/artifacts/card'
import { PickProducts } from '@/features/artifacts/pick-products'
import { useAbility } from '@/hooks/use-ability'
import {
  answerArtifactTry,
  approveArtifact,
  artifactOrdersQuery,
  artifactQuery,
  artifactsQuery,
  deleteArtifact,
  redraftArtifact,
  saveArtifactDraft,
  setArtifactOn,
  tryArtifact,
} from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * One artifact (Manifest's Artifacts): the steps the AI drafted, each with the line of the shop's words it came from,
 * the same as a JSON file to edit by hand, when it opens, and Try it on a real order. Approve makes the waiting
 * version the one customers get.
 */
export function ArtifactPage({ artifactId }: { artifactId: string }) {
  const { data: artifact, error } = useQuery(artifactQuery(artifactId))
  if (error)
    return (
      <div className="flex flex-col gap-3 p-6 text-[13px]">
        <p className="text-muted-foreground">This artifact was deleted.</p>
        <Button asChild variant="outline" className="w-fit">
          <Link to="/agents" search={{ tab: 'artifacts' }}>
            All artifacts
          </Link>
        </Button>
      </div>
    )
  if (!artifact) return <Skeleton className="m-6 h-96 max-w-3xl" />
  return <ArtifactScreen artifact={artifact} />
}

function useArtifactAction(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (act: () => Promise<ArtifactItem>) => act(),
    onSuccess: (next) => {
      queryClient.setQueryData(artifactQuery(id).queryKey, next)
      // Only the list: this artifact's own data is the answer just set.
      void queryClient.invalidateQueries({ queryKey: artifactsQuery.queryKey, exact: true })
    },
    onError: (err) => toast.error(err.message),
  })
}

function ArtifactScreen({ artifact }: { artifact: ArtifactItem }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const navigate = useNavigate()
  const act = useArtifactAction(artifact.id)
  const [view, setView] = useState<'steps' | 'json'>('steps')
  const shown = artifact.draft ?? artifact.definition
  const waiting = Boolean(artifact.draft)
  const remove = useMutation({
    mutationFn: () => deleteArtifact(artifact.id),
    onSuccess: () => void navigate({ to: '/agents', search: { tab: 'artifacts' } }),
  })
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title={artifact.name}
        back={{ to: '/agents', label: 'Artifacts', search: { tab: 'artifacts' } }}
        actions={
          canEdit && (
            <>
              <Switch
                aria-label={`Use ${artifact.name}`}
                checked={artifact.enabled}
                disabled={!artifact.definition || act.isPending}
                onCheckedChange={(on) => act.mutate(() => setArtifactOn(artifact.id, on))}
              />
              <Button
                size="sm"
                disabled={!waiting || act.isPending}
                onClick={() =>
                  act.mutate(async () => {
                    const next = await approveArtifact(artifact.id)
                    toast.success(`v${next.version} is on`)
                    return next
                  })
                }
              >
                {artifact.version ? 'Approve' : 'Approve and turn on'}
              </Button>
            </>
          )
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-3xl flex-col gap-6 px-4 pt-5 pb-16 md:px-6">
            <div className="flex flex-wrap items-center gap-2">
              {artifact.version > 0 && (
                <span className="rounded-[5px] bg-muted px-1.5 font-mono text-[11px] font-medium text-foreground">
                  v{artifact.version}
                </span>
              )}
              {waiting && (
                <span className="rounded-[5px] bg-ai-soft px-1.5 text-xs font-medium text-ai">
                  {artifact.version ? `v${artifact.version + 1} waiting for you` : 'Draft'}
                </span>
              )}
              <span className="text-muted-foreground">
                {artifact.skill ? (
                  <>
                    From the skill{' '}
                    <Link
                      to="/agents/skills/$skillId"
                      params={{ skillId: artifact.skill.id }}
                      className="text-foreground underline underline-offset-2"
                    >
                      {artifact.skill.name}
                      {artifact.skill.version ? ` · v${artifact.skill.version}` : ''}
                    </Link>
                  </>
                ) : (
                  'From your words'
                )}
                {artifact.approvedAt &&
                  ` · approved by ${artifact.approvedBy ?? 'a teammate'} ${formatDistanceToNowStrict(new Date(artifact.approvedAt), { addSuffix: true })}`}
              </span>
            </div>
            {artifact.draftNotes?.question && canEdit && <Question artifact={artifact} act={act} />}
            {shown && (
              <>
                <div className="flex items-center gap-3">
                  <div role="tablist" aria-label="View" className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
                    {(['steps', 'json'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        role="tab"
                        aria-selected={view === v}
                        onClick={() => setView(v)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-medium',
                          view === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
                        )}
                      >
                        {v === 'steps' ? 'Steps' : 'JSON'}
                      </button>
                    ))}
                  </div>
                  <span className="ms-auto text-xs text-muted-foreground">
                    Runs without AI · {shown.steps.length} steps
                  </span>
                </div>
                {view === 'steps' ? (
                  <Steps artifact={artifact} definition={shown} />
                ) : (
                  <JsonEditor
                    key={JSON.stringify(shown)}
                    artifact={artifact}
                    definition={shown}
                    act={act}
                    canEdit={canEdit}
                  />
                )}
                {canEdit && view === 'steps' && <AskChange artifact={artifact} act={act} />}
                <Opens definition={shown} />
              </>
            )}
            {canEdit && (
              <Button
                variant="ghost"
                size="sm"
                className="w-fit text-muted-foreground"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete artifact
              </Button>
            )}
          </div>
        </div>
        <aside aria-label="Try it" className="hidden w-[390px] shrink-0 flex-col border-s bg-sidebar/40 lg:flex">
          <div className="flex h-11 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
            Try it
          </div>
          {shown && <TryIt key={JSON.stringify(shown)} artifact={artifact} definition={shown} />}
        </aside>
      </div>
    </div>
  )
}

type Act = ReturnType<typeof useArtifactAction>

const KIND: Record<ReturnType<typeof stepKind>, { label: string; tone: string }> = {
  ask: { label: 'Tap', tone: 'bg-ai-soft text-ai' },
  input: { label: 'Type', tone: 'bg-ai-soft text-ai' },
  compare: { label: 'Compare', tone: 'bg-ai-soft text-ai' },
  check: { label: 'Check', tone: 'bg-success/10 text-success' },
  show: { label: 'Show', tone: 'bg-muted text-muted-foreground' },
  do: { label: 'Do', tone: 'bg-success/10 text-success' },
}

/** The steps as rows: what the customer sees or what code does, and the line of the shop's words each came from. */
function Steps({ artifact, definition }: { artifact: ArtifactItem; definition: ArtifactDefinition }) {
  const notes = artifact.draft ? artifact.draftNotes : null
  const fromLine = (id: string) => {
    if (!notes) return null
    const lines = notes.sources.find((s) => s.step === id)?.lines ?? []
    if (!lines.length) return 'Added by the AI: your words don’t say it'
    return `From line${lines.length > 1 ? 's' : ''} ${lines.join(', ')} · “${notes.lines[(lines[0] ?? 1) - 1] ?? ''}”`
  }
  return (
    <ol aria-label="Steps" className="flex flex-col rounded-[10px] border">
      {definition.steps.map((s, i) => {
        const kind = stepKind(s)
        return (
          <li key={s.id} className="flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0">
            <span className="w-4 pt-0.5 text-end font-mono text-[11px] text-muted-foreground">{i + 1}</span>
            <span
              className={cn(
                'mt-0.5 w-14 shrink-0 rounded-[4px] py-px text-center font-mono text-[10px] tracking-[0.04em] uppercase',
                KIND[kind].tone,
              )}
            >
              {KIND[kind].label}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <StepBody step={s} />
              {s.when && <span className="text-xs text-muted-foreground">Only when {whenText(s.when)}</span>}
              {fromLine(s.id) && <span className="text-xs text-faint-foreground">{fromLine(s.id)}</span>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

const whenText = (w: Record<string, string | string[]>) =>
  Object.entries(w)
    .map(([k, v]) => `${k} is ${[v].flat().join(' or ')}`)
    .join(' and ')

function StepBody({ step }: { step: ArtifactStep }) {
  if ('ask' in step)
    return (
      <>
        <span className="font-medium text-foreground">{step.ask}</span>
        <span className="flex flex-wrap gap-1.5">
          {step.choices === 'order_items' || step.choices === 'picked_variants' ? (
            <span className="rounded-md px-2 py-0.5 text-xs shadow-[inset_0_0_0_1px] shadow-border">
              {step.choices === 'order_items' ? 'Items from their order' : 'Sizes of the one they picked, in stock'}
            </span>
          ) : (
            step.choices.map((c) => (
              <span key={c.id} className="rounded-md px-2 py-0.5 text-xs shadow-[inset_0_0_0_1px] shadow-border">
                {c.label}
                {c.when && <span className="text-muted-foreground"> · when {whenText(c.when)}</span>}
              </span>
            ))
          )}
        </span>
      </>
    )
  if ('input' in step)
    return (
      <span className="font-medium text-foreground">
        {step.input} <span className="font-normal text-muted-foreground">· {step.kind}</span>
      </span>
    )
  if ('compare' in step)
    return (
      <>
        <span className="font-medium text-foreground">
          2 or {MAX_COMPARE_PRODUCTS} products side by side
          <span className="font-normal text-muted-foreground"> · the AI picks them for the chat</span>
        </span>
        <span className="flex flex-wrap gap-1.5">
          {step.compare.map((r) => (
            <span key={r.row} className="rounded-md px-2 py-0.5 text-xs shadow-[inset_0_0_0_1px] shadow-border">
              {r.label}
            </span>
          ))}
          <span className="rounded-md bg-primary px-2 py-0.5 text-xs text-primary-foreground">{step.pick}</span>
        </span>
      </>
    )
  if ('policy_check' in step)
    return (
      <span className="font-medium text-foreground">
        {'sent_within_days' in step.policy_check
          ? `Sent within ${step.policy_check.sent_within_days} days?`
          : 'Not sent yet?'}
      </span>
    )
  if ('show' in step) return <span className="text-foreground">{step.show}</span>
  if ('order_status' in step)
    return (
      <span className="font-medium text-foreground">
        Where the order is <span className="font-normal text-muted-foreground">· with the tracking link</span>
      </span>
    )
  return (
    <span className="font-medium text-foreground">
      {step.do === 'start_return'
        ? 'Book the return or exchange'
        : step.do === 'cancel_order'
          ? 'Cancel the order'
          : step.do === 'handover'
            ? 'Hand the chat to the team'
            : step.do === 'continue_chat'
              ? 'The AI carries on in the chat'
              : `Add the label “${step.label}”`}
      {step.do === 'continue_chat' && step.note && (
        <span className="block text-xs font-normal text-muted-foreground">{step.note}</span>
      )}
      {step.do === 'cancel_order' && (
        <span className="block text-xs font-normal text-muted-foreground">
          Only before it’s sent. A paid order, or when you haven’t let the AI change orders, goes to you.
        </span>
      )}
      {step.do === 'start_return' && (
        <span className="block text-xs font-normal text-muted-foreground">
          Accepted when it fits your rules and you let the AI decide returns; otherwise, and money back always, it goes
          to you.
        </span>
      )}
    </span>
  )
}

/** The artifact as a JSON file: checked as it's typed, saved as the waiting version. */
function JsonEditor({
  artifact,
  definition,
  act,
  canEdit,
}: {
  artifact: ArtifactItem
  definition: ArtifactDefinition
  act: Act
  canEdit: boolean
}) {
  const start = JSON.stringify(definition, null, 2)
  const [text, setText] = useState(start)
  const check = (() => {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { error: 'It isn’t valid JSON yet' }
    }
    const shape = artifactDefinition.safeParse(parsed)
    if (!shape.success) {
      const issue = shape.error.issues[0]
      return { error: `${issue?.path.join('.') || 'artifact'}: ${issue?.message ?? 'not right'}` }
    }
    const problem = artifactProblems(shape.data)[0]
    if (problem) return { error: `${problem.step ?? 'artifact'}: ${problem.problem}` }
    return { definition: shape.data }
  })()
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Artifact JSON"
        value={text}
        onChange={(e) => setText(e.target.value)}
        readOnly={!canEdit}
        spellCheck={false}
        rows={Math.min(40, start.split('\n').length + 2)}
        className="font-mono text-[12px] leading-relaxed"
      />
      <div className="flex items-center gap-2">
        {check.error ? (
          <span role="alert" className="text-xs text-destructive">
            {check.error}
          </span>
        ) : (
          <span className="text-xs text-success">Valid · money back always asks you, whatever the file says</span>
        )}
        <span className="flex-1" />
        {canEdit && (
          <>
            <Button size="sm" variant="ghost" disabled={text === start} onClick={() => setText(start)}>
              Discard
            </Button>
            <Button
              size="sm"
              disabled={text === start || !check.definition || act.isPending}
              onClick={() => {
                const next = check.definition
                if (next)
                  act.mutate(async () => {
                    const saved = await saveArtifactDraft(artifact.id, next)
                    toast.success('Saved as the waiting version')
                    return saved
                  })
              }}
            >
              Save
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

/** The AI's one question when the shop's words left a gap; the answer redrafts it (and goes into its words). */
function Question({ artifact, act }: { artifact: ArtifactItem; act: Act }) {
  const q = artifact.draftNotes?.question
  if (!q) return null
  return (
    <section
      aria-label="One thing your words don’t say"
      className="flex flex-col gap-2.5 rounded-[12px] border border-ai/20 bg-ai-soft/40 p-3.5"
    >
      <span className="font-semibold text-ai">One thing your words don’t say</span>
      <p className="text-foreground">{q.text}</p>
      <div className="flex flex-wrap gap-1.5">
        {q.choices.map((choice) => (
          <Button
            key={choice}
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => act.mutate(() => redraftArtifact(artifact.id, { answer: choice }))}
          >
            {choice}
          </Button>
        ))}
        {act.isPending && <Spinner className="ms-1 self-center" />}
      </div>
    </section>
  )
}

/** A bigger change, asked for in words: the AI redrafts the waiting version. */
function AskChange({ artifact, act }: { artifact: ArtifactItem; act: Act }) {
  const [change, setChange] = useState('')
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (change.trim().length >= 3)
          act.mutate(async () => {
            const next = await redraftArtifact(artifact.id, { change: change.trim() })
            setChange('')
            return next
          })
      }}
    >
      <Input
        aria-label="Ask for a change"
        value={change}
        onChange={(e) => setChange(e.target.value.slice(0, 300))}
        placeholder="Ask for a change: “ask for a photo when it’s damaged”"
        disabled={act.isPending}
      />
      <Button type="submit" size="sm" disabled={change.trim().length < 3 || act.isPending}>
        {act.isPending && <Spinner data-icon="inline-start" />}
        Change
      </Button>
    </form>
  )
}

function Opens({ definition }: { definition: ArtifactDefinition }) {
  const rows = [
    ['Opens for', definition.opens_on],
    ['Not for', definition.not_for ?? '–'],
    ['Channels', definition.channels.join(' · ')],
  ]
  return (
    <section aria-label="When it opens" className="flex flex-col gap-2">
      <h2 className="font-semibold text-foreground">When it opens</h2>
      <dl className="flex flex-col rounded-[10px] border">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 border-t px-3.5 py-2 first:border-t-0">
            <dt className="w-24 shrink-0 text-muted-foreground">{k}</dt>
            <dd className="text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Try it as a customer would, on a real order (or products to compare): the waiting version (or the one in use). Nothing is booked. */
function TryIt({ artifact, definition }: { artifact: ArtifactItem; definition: ArtifactDefinition }) {
  const needsOrder = artifactNeedsOrder(definition)
  const needsProducts = artifactNeedsProducts(definition)
  const { data: orders = [] } = useQuery({ ...artifactOrdersQuery(artifact.id), enabled: needsOrder })
  const [order, setOrder] = useState<number | null>(null)
  const [products, setProducts] = useState<string[]>([])
  const [card, setCard] = useState<ArtifactCard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = useMutation({
    mutationFn: () =>
      tryArtifact(artifact.id, {
        orderNumber: order ?? undefined,
        productIds: needsProducts ? products : undefined,
      }),
    onSuccess: (c) => {
      setCard(c)
      setError(null)
    },
    onError: (err) => setError(err.message),
  })
  const answer = useMutation({
    mutationFn: (a: string) => answerArtifactTry(card?.runId ?? '', a),
    onSuccess: (c) => {
      setCard(c)
      setError(null)
    },
    onError: (err) => setError(err.message),
  })
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <div className="flex items-center gap-2">
        {needsOrder && (
          <select
            aria-label="Order to try it on"
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-[13px]"
            value={order ?? ''}
            onChange={(e) => setOrder(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Pick an order</option>
            {orders.map((o) => (
              <option key={o.number} value={o.number}>
                #{o.number} · {o.customer ?? 'A customer'} · {o.status}
              </option>
            ))}
          </select>
        )}
        {needsProducts && <PickProducts value={products} onChange={setProducts} />}
        <Button
          size="sm"
          variant="outline"
          disabled={(needsOrder && !order) || (needsProducts && products.length < 2) || start.isPending}
          onClick={() => start.mutate()}
        >
          {card ? 'Start again' : 'Start'}
        </Button>
      </div>
      {card ? (
        <ArtifactCardView card={card} onAnswer={(a) => answer.mutate(a)} busy={answer.isPending} error={error} />
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          {error ?? 'Tap through it as a customer. Nothing is booked.'}
        </p>
      )}
    </div>
  )
}
