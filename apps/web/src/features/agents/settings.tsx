import { type AgentSummary, AI_PROVIDERS, CUSTOMER_TOOL_GROUPS, formatUsd, updateAgentBody } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Pencil } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { MarkdownEditor } from '@/components/markdown-editor'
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
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { agentPromptQuery, agentsQuery, agentTestsQuery, aiSettingsQuery, updateAgent } from '@/lib/api'
import { cn } from '@/lib/utils'
import { BuiltIn } from './wakes-on'

const SHOP_MODEL = 'shop'
const MAX_WORDS = updateAgentBody.shape.instructions.unwrap().maxLength ?? 8000

/** Save and Discard, always shown; enabled once something changed. */
function SaveRow({
  dirty,
  saving,
  onDiscard,
  onSave,
}: {
  dirty: boolean
  saving: boolean
  onDiscard: () => void
  onSave: () => void
}) {
  return (
    <div className="flex items-center justify-end gap-2">
      <Button type="button" variant="ghost" disabled={!dirty || saving} onClick={onDiscard}>
        Discard
      </Button>
      <Button type="button" disabled={!dirty || saving} onClick={onSave}>
        Save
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
 * The owner's own words for an agent that has no settings form of its own. A customer agent also says when it
 * steps in: routing goes by those words.
 */
export function AgentInstructions({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [text, setText] = useState(agent.instructions)
  const [topics, setTopics] = useState(agent.topics)
  // Bumped on Discard so the editor reloads the saved text.
  const [resets, setResets] = useState(0)
  const { saving, save } = useSave(agent)
  const customer = agent.kind === 'customer'
  const dirty = text.trim() !== agent.instructions.trim() || (customer && topics.trim() !== agent.topics.trim())
  return (
    <section className="flex max-w-3xl flex-col gap-5">
      {customer && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <label htmlFor="agent-topics" className="font-semibold text-foreground">
              When it steps in
            </label>
            <p className="text-muted-foreground">
              Chats about these go to it; everything else stays with the sales agent.
            </p>
          </div>
          <Textarea
            id="agent-topics"
            value={topics}
            onChange={(e) => setTopics(e.target.value.slice(0, 500))}
            rows={2}
            disabled={!canEdit}
            placeholder="Returns, exchanges, wrong size or a damaged item"
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="font-semibold text-foreground">Your instructions</h3>
          <p className="text-muted-foreground">Plain sentences. It follows these every time.</p>
        </div>
        <MarkdownEditor
          key={resets}
          value={text}
          onChange={(v) => setText(v.slice(0, MAX_WORDS))}
          minRows={6}
          disabled={!canEdit}
          placeholder={
            customer
              ? 'Offer an exchange first. Ask for the order number before starting a return.'
              : 'Keep reports short, in bullet points. Reply in the language I write in.'
          }
        />
      </div>
      {canEdit && (
        <SaveRow
          dirty={dirty && (!customer || topics.trim().length >= 3)}
          saving={saving}
          onDiscard={() => {
            setText(agent.instructions)
            setTopics(agent.topics)
            setResets((n) => n + 1)
          }}
          onSave={() => void save({ instructions: text, ...(customer ? { topics } : {}) })}
        />
      )}
    </section>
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
  // It goes live only once every test passed on its latest run (checked again when saving).
  const ready = tests !== undefined && passed === all.length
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
            {passed < all.length && <span className="text-muted-foreground"> · fix the failed ones first</span>}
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
