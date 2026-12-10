import {
  type AgentSummary,
  AI_PROVIDERS,
  CUSTOMER_TOOL_GROUPS,
  formatUsd,
  goLiveReady,
  MAX_AGENT_STEPS,
  MAX_HAND_OVERS,
  type TestChatRunSummary,
  updateAgentBody,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Pencil } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { StepsEditor } from '@/components/agents/steps-editor'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import {
  agentPromptQuery,
  agentsQuery,
  agentTestsQuery,
  aiSettingsQuery,
  checkAgentSteps,
  updateAgent,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { TryOnChats, useTrialRunning } from './trial'
import { BuiltIn } from './wakes-on'

const SHOP_MODEL = 'shop'

/** Save and Discard, always shown; enabled once something changed. */
function SaveRow({
  dirty,
  saving,
  onDiscard,
  onSave,
  extra,
  saveLabel = 'Save',
}: {
  dirty: boolean
  saving: boolean
  onDiscard: () => void
  onSave: () => void
  /** Another action beside Save, e.g. "Check first". */
  extra?: ReactNode
  saveLabel?: string
}) {
  return (
    <div className="flex items-center justify-end gap-2">
      <Button type="button" variant="ghost" disabled={!dirty || saving} onClick={onDiscard}>
        Discard
      </Button>
      {extra}
      <Button type="button" disabled={!dirty || saving} onClick={onSave}>
        {saveLabel}
      </Button>
    </div>
  )
}

function useSave(agent: AgentSummary) {
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  return {
    saving,
    save: async (body: Parameters<typeof updateAgent>[1]) => {
      setSaving(true)
      try {
        await updateAgent(agent.id, body)
        await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
        toast.success('Saved')
        return true
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Couldn’t save')
        return false
      } finally {
        setSaving(false)
      }
    },
  }
}

/**
 * What an agent does, in the owner's words: when it steps in (customer agents; routing goes by those words), its
 * steps in order, and when it hands the chat to the team. Each step is its own line.
 */
export function AgentInstructions({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [steps, setSteps] = useState(agent.steps)
  const [handOver, setHandOver] = useState(agent.handOver)
  const [topics, setTopics] = useState(agent.topics)
  const { saving, save } = useSave(agent)
  const customer = agent.kind === 'customer'
  const { data: tests = [] } = useQuery({ ...agentTestsQuery(agent.id), enabled: customer })
  // While a new version is tried on some chats, these words stay as they are (it's compared against them).
  const locked = useTrialRunning(agent.id)
  // "Check first": its tests with these steps in place, against their last results; nothing is saved.
  const check = useMutation({
    mutationFn: () => checkAgentSteps(agent.id, { steps, handOver: customer ? handOver : [] }),
    onError: (err) => toast.error(err.message),
  })
  const same = (a: string[], b: string[]) => a.join('\n') === b.join('\n')
  const dirty =
    !same(steps, agent.steps) ||
    (customer && (!same(handOver, agent.handOver) || topics.trim() !== agent.topics.trim()))
  // What "Try on some chats" tries: the changed steps and hand-over; a change to when it steps in is saved for all.
  const trialChanges =
    dirty && topics.trim() === agent.topics.trim()
      ? {
          ...(same(steps, agent.steps) ? {} : { steps }),
          ...(same(handOver, agent.handOver) ? {} : { handOver }),
        }
      : null
  const discard = () => {
    setSteps(agent.steps)
    setHandOver(agent.handOver)
    setTopics(agent.topics)
    check.reset()
  }
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      {customer && (
        <div className="flex flex-col gap-2">
          <label htmlFor="agent-topics" className="font-semibold text-foreground">
            When it steps in
          </label>
          <Textarea
            id="agent-topics"
            value={topics}
            onChange={(e) => setTopics(e.target.value.slice(0, 500))}
            rows={2}
            disabled={!canEdit || locked}
            placeholder="Returns, exchanges, wrong size or a damaged item"
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="font-semibold text-foreground">Steps</h3>
        <StepsEditor
          label="Step"
          value={steps}
          onChange={setSteps}
          disabled={!canEdit || locked}
          max={MAX_AGENT_STEPS}
          placeholder={customer ? 'Offer an exchange first.' : 'Keep reports short, in bullet points.'}
        />
      </div>
      {customer && (
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold text-foreground">Hands to you when</h3>
          <StepsEditor
            label="Reason"
            numbered={false}
            addLabel="Add a reason"
            value={handOver}
            onChange={setHandOver}
            disabled={!canEdit || locked}
            max={MAX_HAND_OVERS}
            placeholder="They want their money back."
          />
        </div>
      )}
      {check.data && !check.isPending && <CheckResult summary={check.data} />}
      {canEdit && locked && <p className="text-muted-foreground">Finish trying the new version to change these.</p>}
      {canEdit && (
        <SaveRow
          dirty={!locked && dirty && (!customer || topics.trim().length >= 3)}
          saving={saving}
          onDiscard={discard}
          onSave={() => void save({ steps, ...(customer ? { topics, handOver } : {}) }).then(() => check.reset())}
          saveLabel={customer && agent.status === 'live' ? 'Save for all' : 'Save'}
          extra={
            customer && (
              <>
                {tests.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={locked || !dirty || saving || check.isPending}
                    onClick={() => check.mutate()}
                  >
                    {check.isPending && <Spinner data-icon="inline-start" />}
                    Check first
                  </Button>
                )}
                <TryOnChats agent={agent} changes={trialChanges} disabled={locked || saving} onStarted={discard} />
              </>
            )
          }
        />
      )}
    </section>
  )
}

/** What "Check first" found: tests that got worse, better, or stayed the same with the new steps. */
function CheckResult({ summary }: { summary: TestChatRunSummary }) {
  const worse = summary.results.filter((r) => r.was === true && !r.passed)
  const better = summary.results.filter((r) => r.was === false && r.passed)
  return (
    <div aria-label="Check result" role="status" className="flex flex-col gap-2 rounded-[10px] border p-3.5">
      <p className="font-medium text-foreground">
        With these steps, {summary.passed} of {summary.total} tests pass
        {worse.length ? ` · ${worse.length} got worse` : ''}
        {better.length ? ` · ${better.length} got better` : ''}
      </p>
      {worse.map((r) => (
        <p key={r.testId} className="text-muted-foreground">
          <span className="text-destructive">Worse:</span> “{r.name}”{r.why ? ` · ${r.why}` : ''}
        </p>
      ))}
      {!worse.length && <p className="text-muted-foreground">Nothing got worse. Save when you’re ready.</p>}
    </div>
  )
}

/** Puts a customer agent live, or back to a draft that takes no chats. */
export function GoLiveButton({ agent }: { agent: AgentSummary }) {
  const { saving, save } = useSave(agent)
  const [checking, setChecking] = useState(false)
  const live = agent.status === 'live'
  return (
    <>
      <Button
        size="sm"
        variant={live ? 'ghost' : 'default'}
        className="h-6 px-2 text-xs"
        disabled={saving}
        // Going live shows what it will do first (Intercom's publish summary); back to draft is one click.
        onClick={() => (live ? void save({ status: 'draft' }) : setChecking(true))}
      >
        {live ? 'Back to draft' : 'Go live'}
      </Button>
      <Dialog open={checking} onOpenChange={setChecking}>
        <DialogContent className="sm:max-w-lg">
          {checking && (
            <GoLiveSummary
              agent={agent}
              saving={saving}
              onCancel={() => setChecking(false)}
              onGoLive={async () => {
                if (await save({ status: 'live' })) setChecking(false)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Before a customer agent goes live: what it can do, what it changes, what it never does, and how its tests went. */
function GoLiveSummary({
  agent,
  saving,
  onCancel,
  onGoLive,
}: {
  agent: AgentSummary
  saving: boolean
  onCancel: () => void
  onGoLive: () => void
}) {
  const { data: tests } = useQuery(agentTestsQuery(agent.id))
  const groups = CUSTOMER_TOOL_GROUPS.filter((g) => agent.toolGroups.includes(g.id))
  const looks = groups.filter((g) => !g.changes).map((g) => g.label)
  const acts = groups.filter((g) => g.changes).map((g) => g.label)
  const all = tests ?? []
  const ran = all.filter((t) => t.last)
  const passed = ran.filter((t) => t.last?.passed).length
  // It goes live at 95% of its tests passing on their latest run, with every must-pass test passed (checked again when
  // saving).
  const ready =
    tests !== undefined && goLiveReady(all.map((t) => ({ passed: t.last?.passed ?? null, safety: t.safety })))
  const safetyFailed = all.some((t) => t.safety && t.last && !t.last.passed)
  const column = (title: string, tone: string, items: string[], empty: string) => (
    <div className="flex flex-col gap-1.5 rounded-xl border p-3">
      <span className={cn('font-semibold', tone)}>{title}</span>
      {items.length ? (
        items.map((i) => <span key={i}>{i}</span>)
      ) : (
        <span className="text-muted-foreground">{empty}</span>
      )}
    </div>
  )
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <DialogHeader>
        <DialogTitle className="text-[15px]">Put {agent.name} live?</DialogTitle>
        <DialogDescription>It takes new chats about: {agent.topics || 'its topics'}.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {column('Looks up', 'text-success', looks, 'Nothing')}
        {column('Takes actions', 'text-warning-foreground', acts, 'None')}
        {column('Never does', 'text-destructive', agent.neverRules, 'No rules set')}
      </div>
      {acts.length > 0 && <p className="text-xs text-muted-foreground">Anything with money still asks you first.</p>}
      <p className="rounded-lg border px-3 py-2">
        {!all.length ? (
          <span className="text-muted-foreground">No tests yet.</span>
        ) : ran.length < all.length ? (
          <span className="text-muted-foreground">Run its tests first. It goes live once they pass.</span>
        ) : (
          <>
            <strong>
              Tests: {passed} of {all.length} passed
            </strong>
            {safetyFailed ? (
              <span className="text-muted-foreground"> · a must-pass test failed: fix it first</span>
            ) : (
              !ready && <span className="text-muted-foreground"> · 95% must pass</span>
            )}
          </>
        )}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Keep as draft
        </Button>
        <Button disabled={saving || !ready} onClick={onGoLive}>
          Go live
        </Button>
      </DialogFooter>
    </div>
  )
}

/** A side-panel value that opens a small editor in place, like Multica's agent panel. */
function EditableValue({
  label,
  children,
  editor,
  disabled,
}: {
  label: string
  children: ReactNode
  editor: (close: () => void) => ReactNode
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (disabled) return <span className="min-w-0 truncate text-foreground">{children}</span>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Change ${label.toLowerCase()}`}
          className="group -mx-1.5 -my-0.5 flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-start text-foreground hover:bg-accent"
        >
          <span className="min-w-0 truncate">{children}</span>
          <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-[13px]">
        {open && editor(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}

/** Model (or the model for routines): the shop's own, or another from its provider. Saves on pick. */
export function ModelValue({ agent, field }: { agent: AgentSummary; field: 'model' | 'cheapModel' }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: ai } = useQuery(aiSettingsQuery)
  const { save } = useSave(agent)
  const current = agent[field]
  const listed = AI_PROVIDERS.find((p) => p.id === ai?.provider)?.models ?? []
  const options = [...new Set([...listed, current].filter((m): m is string => Boolean(m)))]
  const shown = current ?? (field === 'cheapModel' ? agent.model : null) ?? ai?.model ?? 'Not set'
  return (
    <EditableValue
      label={field === 'model' ? 'Model' : 'Job model'}
      disabled={!canEdit}
      editor={(close) => (
        <div className="flex flex-col gap-1">
          {[SHOP_MODEL, ...options].map((m) => {
            const value = m === SHOP_MODEL ? null : m
            return (
              <button
                key={m}
                type="button"
                onClick={async () => {
                  close()
                  if (value !== current) await save({ [field]: value })
                }}
                className={cn(
                  'flex items-center justify-between rounded-md px-2 py-1.5 text-start hover:bg-accent',
                  value === current && 'font-medium text-foreground',
                )}
              >
                {m === SHOP_MODEL ? `Same as the shop${ai?.model ? ` (${ai.model})` : ''}` : m}
                {value === current && <Check className="size-3.5 text-primary" />}
              </button>
            )
          })}
          <p className="px-2 pt-1 text-xs text-muted-foreground">
            Uses the key from{' '}
            <Link to="/settings/ai-model" className="font-medium text-primary hover:underline">
              Models & keys
            </Link>
            .
            {field === 'model' &&
              (current ? ' If it fails, the shop’s model answers.' : ' If it fails, a teammate takes the chat.')}
          </p>
        </div>
      )}
    >
      {shown.split('/').pop()}
    </EditableValue>
  )
}

/** Its own monthly cap, on top of the shop's. */
export function LimitValue({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  return (
    <EditableValue
      label="Monthly limit"
      disabled={!canEdit}
      editor={(close) => <LimitEditor agent={agent} close={close} />}
    >
      {agent.monthlyLimitUsd ? `${formatUsd(agent.monthlyLimitUsd)} a month` : 'None'}
    </EditableValue>
  )
}

function LimitEditor({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const [limit, setLimit] = useState(agent.monthlyLimitUsd?.toString() ?? '')
  const { saving, save } = useSave(agent)
  const value = limit.trim() ? Number(limit) : null
  const ok = value === null || (Number.isFinite(value) && value > 0)
  const submit = async (next: number | null) => {
    if (await save({ monthlyLimitUsd: next })) close()
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) void submit(value)
      }}
    >
      <label htmlFor={`${agent.id}-limit`} className="font-medium text-foreground">
        Monthly limit
      </label>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">$</span>
        <Input
          id={`${agent.id}-limit`}
          inputMode="decimal"
          autoFocus
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          placeholder="No limit"
          aria-invalid={!ok}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {agent.kind === 'customer'
          ? 'Past it, chats go to your team.'
          : 'Past it, its routines pause. Chats still get answers.'}
      </p>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={saving || agent.monthlyLimitUsd === null}
          onClick={() => void submit(null)}
        >
          Remove limit
        </Button>
        <Button type="submit" size="sm" disabled={saving || !ok || value === agent.monthlyLimitUsd}>
          Save
        </Button>
      </div>
    </form>
  )
}

/**
 * What a customer agent must never say or do, one rule a line. Every reply is checked against them before it is
 * sent (the reply guard), so they hold even when its instructions don't.
 */
export function NeverRules({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [rules, setRules] = useState(agent.neverRules)
  const [next, setNext] = useState('')
  const { saving, save } = useSave(agent)
  const dirty = rules.join('\n') !== agent.neverRules.join('\n')
  const add = () => {
    const rule = next.trim()
    if (rule.length < 3 || rules.includes(rule) || rules.length >= 20) return
    setRules([...rules, rule])
    setNext('')
  }
  return (
    <section aria-label="Never" className="flex max-w-3xl flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">Never</h3>
        <p className="text-muted-foreground">Checked in every reply before it is sent.</p>
      </div>
      {rules.length > 0 && (
        <ul className="flex flex-col overflow-hidden rounded-xl border">
          {rules.map((rule) => (
            <li key={rule} className="flex items-center gap-3 border-b px-3 py-2 last:border-b-0">
              <span className="min-w-0 flex-1">{rule}</span>
              {canEdit && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Remove ${rule}`}
                  onClick={() => setRules(rules.filter((r) => r !== rule))}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <Input
            aria-label="New rule"
            value={next}
            maxLength={200}
            onChange={(e) => setNext(e.target.value)}
            placeholder="e.g. Promise when a refund lands"
          />
          <Button type="submit" variant="outline" disabled={next.trim().length < 3}>
            Add
          </Button>
        </form>
      )}
      {canEdit && (
        <SaveRow
          dirty={dirty}
          saving={saving}
          onDiscard={() => setRules(agent.neverRules)}
          onSave={() => void save({ neverRules: rules })}
        />
      )}
    </section>
  )
}

/** Name and job of an agent the owner made, edited from its name in the side panel. */
export function IdentityEditor({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const [name, setName] = useState(agent.name)
  const [job, setJob] = useState(agent.job)
  const { saving, save } = useSave(agent)
  const valid = updateAgentBody.shape.name.unwrap().safeParse(name).success
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (valid && (await save({ name, job }))) close()
      }}
    >
      <label htmlFor={`${agent.id}-name`} className="font-medium text-foreground">
        Name
      </label>
      <Input id={`${agent.id}-name`} autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <label htmlFor={`${agent.id}-job`} className="font-medium text-foreground">
        What it does
      </label>
      <Textarea id={`${agent.id}-job`} rows={2} value={job} maxLength={160} onChange={(e) => setJob(e.target.value)} />
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={saving || !valid || (name === agent.name && job === agent.job)}>
          Save
        </Button>
      </div>
    </form>
  )
}

/** The instructions the app writes for an agent, read-only, so nothing it reads is hidden. */
export function BuiltInInstructions({ agent }: { agent: AgentSummary }) {
  const [open, setOpen] = useState(false)
  const { data, isPending } = useQuery({ ...agentPromptQuery(agent.id), enabled: open })
  return (
    <section className="flex max-w-3xl flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-start"
        aria-expanded={open}
      >
        <h3 className="font-semibold text-foreground">Built-in instructions</h3>
        <BuiltIn />
        <ChevronDown
          className={cn('ms-auto size-4 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>
      <p className="text-muted-foreground">
        What the app tells it, with your shop’s details filled in. Your instructions come after these.
      </p>
      {open &&
        (isPending ? (
          <Skeleton className="h-40 rounded-xl" />
        ) : (
          <pre className="max-h-96 overflow-auto rounded-xl border bg-muted/40 p-4 font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {data?.text || 'Set up a model in Models & keys to see them.'}
          </pre>
        ))}
    </section>
  )
}
