import { type AgentId, type Playbook, type PlaybookBody, playbookBody, SKILL_CHECK_ACTIONS } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Link2, Pencil, Plus, Unlink, Workflow, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { submitWith, useAppForm } from '@/components/form'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FormDialogBody, FormDialogContent, FormDialogFooter, FormDialogHeader } from '@/components/ui/form-dialog'
import { Input } from '@/components/ui/input'
import { MultiSelect } from '@/components/ui/multi-select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAgents } from '@/features/agents/use-agents'
import { useAbility } from '@/hooks/use-ability'
import { deletePlaybook, playbooksQuery, savePlaybook, testsAfterEditsQuery } from '@/lib/api'
import { ownerText } from '@/lib/owner-text'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { endsText, today } from '../components/ends'
import { LearnedTag, useLearned } from '../components/learned-tag'
import { useCheckedSkillSave } from './checked-save'
import { type DraftCheck, fromDraft, SkillChecks, toDraft } from './checks'
import { type SkillExtrasValue, SkillHandOver, SkillTone, SkillUses } from './extras'
import { SkillHistory } from './history'
import { BrokenTests } from './test-check'

/** A starting point: the words, and the agents it's for when not the sales agent. */
type Example = Pick<PlaybookBody, 'name' | 'trigger' | 'instructions'> & { agents?: AgentId[] }

/**
 * Skills: with `agent`, the ones that agent uses (attach more from the library, or remove); without, the shop's own
 * skills on the Agents page, each showing which agents use it. There New and Add from file sit in the page's header
 * and the ready-made skills follow below, so this is only the list.
 */
export function SettingsPlaybooks({ agent, openSkill }: { agent?: AgentId; openSkill?: string } = {}) {
  const { data: all = [], isPending } = useQuery(playbooksQuery)
  const navigate = useNavigate()
  const items = agent ? all.filter((p) => p.agents.includes(agent)) : all
  const learned = useLearned('playbookId')
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<Editing>(null)
  const [attaching, setAttaching] = useState(false)
  // On an agent's page a skill opens read-only; a skill is edited on its own page.
  const [viewing, setViewing] = useState<Playbook | null>(null)
  const open = (p: Playbook) => void navigate({ to: '/agents/skills/$skillId', params: { skillId: p.id } })
  // Old links (?skill=) open the skill's page.
  const linked = openSkill ? all.find((p) => p.id === openSkill) : undefined
  useEffect(() => {
    if (linked) void navigate({ to: '/agents/skills/$skillId', params: { skillId: linked.id }, replace: true })
  }, [linked, navigate])
  const closeEditor = () => setEditing(null)
  const others = agent ? all.filter((p) => !p.agents.includes(agent)) : []
  const list = agent && items.length > 0 && (
    <SettingsBox>
      {items.map((p) => (
        <PlaybookRow
          key={p.id}
          playbook={p}
          canEdit={canEdit}
          onEdit={() => (agent ? setViewing(p) : open(p))}
          learned={learned.get(p.id)}
          agent={agent}
        />
      ))}
    </SettingsBox>
  )

  if (!agent) {
    return (
      <section aria-label="Your skills" className="flex flex-col gap-2.5">
        {isPending && <Skeleton className="h-40" />}
        {items.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {items.map((p) => (
              <SkillCard key={p.id} playbook={p} canEdit={canEdit} onEdit={() => open(p)} learned={learned.get(p.id)} />
            ))}
          </ul>
        )}
        {!isPending && items.length === 0 && (
          <p className="rounded-[10px] border border-dashed px-4 py-6 text-center text-muted-foreground">
            No skills yet. Turn one on from Browse, or write your own with New.
          </p>
        )}
      </section>
    )
  }

  return (
    <ContentSection
      desc="The skills this agent uses. It follows the one that fits."
      action={
        canEdit && (
          <Button onClick={() => setAttaching(true)} className="max-md:h-10">
            <Link2 data-icon="inline-start" />
            Attach skill
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40" />}
      {list}
      {!isPending && items.length === 0 && (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
          No skills yet. Attach one from the library.
        </p>
      )}
      <PlaybookDialog value={editing} agent={agent} onClose={closeEditor} />
      <SkillSheet playbook={viewing} agent={agent} canEdit={canEdit} onClose={() => setViewing(null)} />
      <AttachDialog
        open={attaching}
        onOpenChange={setAttaching}
        agent={agent}
        skills={others}
        onNew={() => {
          setAttaching(false)
          setEditing('new')
        }}
      />
    </ContentSection>
  )
}

/** What a skill row or card does: delete it, take it off an agent, and its one line of use. */
function usePlaybook(playbook: Playbook, agent?: AgentId) {
  const queryClient = useQueryClient()
  const refetch = () => void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
  const remove = useMutation({
    mutationFn: () => deletePlaybook(playbook.id),
    onSuccess: () => {
      toast.success(`Removed ${playbook.name}`)
      refetch()
    },
    onError: (err) => toast.error(err.message),
  })
  const detach = useMutation({
    mutationFn: () => savePlaybook({ ...playbook, agents: playbook.agents.filter((a) => a !== agent) }, playbook.id),
    onSuccess: () => {
      toast.success(`Removed ${playbook.name} from this agent; it stays in your skills`)
      refetch()
    },
    onError: (err) => toast.error(err.message),
  })
  const inUse = playbook.enabled && !playbook.ended
  const checkCount = playbook.checks.reduce((n, c) => n + c.needs.length, 0)
  const ends = endsText(playbook)

  const usage = [
    playbook.runs.total
      ? `Followed ${playbook.runs.last7d} times this week · last ${formatDistanceToNowStrict(new Date(playbook.runs.lastAt ?? Date.now()), { addSuffix: true })}`
      : 'Not used yet',
    checkCount > 0 && `${checkCount} ${checkCount === 1 ? 'check' : 'checks'}`,
    ends,
  ]
    .filter(Boolean)
    .join(' · ')
  return { remove, detach, inUse, usage }
}

/** A skill on an agent's page: what it's for, how it's used, and Remove from this agent. */
export function PlaybookRow({
  playbook,
  canEdit,
  onEdit,
  learned,
  agent,
}: {
  playbook: Playbook
  canEdit: boolean
  onEdit: () => void
  /** Set when the AI learned it: the chat it came from, if any. */
  learned?: string | null
  agent: AgentId
}) {
  const { detach, inUse, usage } = usePlaybook(playbook, agent)
  return (
    <div className={cn('flex items-start gap-3 border-b px-4 py-3.5 last:border-b-0', !inUse && 'bg-muted/40')}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Workflow className="size-4" />
      </span>
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-col gap-0.5 text-start">
        <span
          className={cn('flex items-center gap-2 font-medium', inUse ? 'text-foreground' : 'text-muted-foreground')}
        >
          {playbook.name}
          {playbook.ended && <Badge variant="outline">Ended</Badge>}
        </span>
        <span className="line-clamp-2 text-xs text-muted-foreground">When: {ownerText(playbook.trigger)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{usage}</span>
      </button>
      {learned !== undefined && <LearnedTag chat={learned} />}
      {!playbook.enabled && <span className="text-xs text-muted-foreground">Off for all agents</span>}
      {canEdit && (
        <Button size="sm" variant="ghost" disabled={detach.isPending} onClick={() => detach.mutate()}>
          <Unlink data-icon="inline-start" />
          Remove
        </Button>
      )}
    </div>
  )
}

/**
 * A skill as a card on the Agents page, the same shape as the agent and prebuilt cards: what it's for and when, how
 * it's used, the agents that use it, and Remove (asked first). The card opens the skill, where it's turned on or off.
 */
export function SkillCard({
  playbook,
  canEdit,
  onEdit,
  learned,
}: {
  playbook: Playbook
  canEdit: boolean
  onEdit: () => void
  learned?: string | null
}) {
  const { nameOf } = useAgents()
  const { remove, inUse, usage } = usePlaybook(playbook)
  const [asking, setAsking] = useState(false)
  const agents = playbook.agents.length ? playbook.agents.map(nameOf).join(', ') : 'No agent uses it'
  return (
    <li
      className={cn(
        'relative flex h-full flex-col gap-3 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40',
        !inUse && 'bg-muted/40',
      )}
    >
      <span className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border bg-background text-muted-foreground">
          <Workflow className="size-4.5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={onEdit}
              disabled={!canEdit}
              className={cn(
                'truncate text-start font-medium after:absolute after:inset-0 disabled:cursor-default',
                inUse ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {playbook.name}
            </button>
            {playbook.ended && <Badge variant="outline">Ended</Badge>}
          </span>
          <span className="line-clamp-2 text-muted-foreground">When: {ownerText(playbook.trigger)}</span>
        </span>
      </span>
      <span className="truncate text-muted-foreground tabular-nums">{usage}</span>
      <span className="relative z-10 mt-auto flex items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground">
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            aria-hidden
            className={cn('size-1.5 shrink-0 rounded-full', inUse ? 'bg-success' : 'bg-faint-foreground')}
          />
          <span className="truncate">{playbook.enabled ? agents : `Off · ${agents}`}</span>
        </span>
        {learned !== undefined && <LearnedTag chat={learned} />}
        {canEdit && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={remove.isPending}
            onClick={() => setAsking(true)}
            aria-label={`Remove ${playbook.name}`}
          >
            {remove.isPending && <Spinner data-icon="inline-start" />}
            Remove
          </Button>
        )}
      </span>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {playbook.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              No agent will use it again, and its tests go too. To pause it instead, open it and turn it off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}

type Editing = Playbook | Example | 'new' | null

/** A skill as an agent's page shows it: the whole thing, read-only, with the way to the library to edit it. */
function SkillSheet({
  playbook,
  agent,
  canEdit,
  onClose,
}: {
  playbook: Playbook | null
  agent: AgentId
  canEdit: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const { nameOf } = useAgents()
  const detach = useMutation({
    mutationFn: (p: Playbook) => savePlaybook({ ...p, agents: p.agents.filter((a) => a !== agent) }, p.id),
    onSuccess: (_, p) => {
      toast.success(`Removed ${p.name} from this agent; it stays in the library`)
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Sheet open={playbook !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        {playbook && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle>{playbook.name}</SheetTitle>
              <SheetDescription>When: {ownerText(playbook.trigger)}</SheetDescription>
            </SheetHeader>
            <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4 text-[13px]">
              <p className="whitespace-pre-wrap leading-relaxed">{playbook.instructions}</p>
              {playbook.checks.map((c) => (
                <div key={c.action} className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">
                    Before the AI can {SKILL_CHECK_ACTIONS[c.action].toLowerCase()}
                  </span>
                  <ul className="list-disc ps-5 text-muted-foreground">
                    {c.needs.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              ))}
              <SkillHistory playbookId={playbook.id} canEdit={canEdit} />
              <dl className="flex flex-col gap-1.5 text-muted-foreground">
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0">Used by</dt>
                  <dd className="text-foreground">{playbook.agents.map(nameOf).join(', ')}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0">Followed</dt>
                  <dd className="text-foreground tabular-nums">
                    {playbook.runs.total ? `${playbook.runs.last7d} times this week` : 'Not used yet'}
                  </dd>
                </div>
                {(!playbook.enabled || playbook.endsOn) && (
                  <div className="flex gap-2">
                    <dt className="w-20 shrink-0">Status</dt>
                    <dd className="text-foreground first-letter:uppercase">
                      {playbook.enabled ? endsText(playbook) : 'Off for all agents'}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
            {canEdit && (
              <SheetFooter className="flex-row border-t">
                <Button asChild>
                  <Link to="/agents/skills/$skillId" params={{ skillId: playbook.id }}>
                    <Pencil data-icon="inline-start" />
                    Open
                  </Link>
                </Button>
                <Button variant="ghost" disabled={detach.isPending} onClick={() => detach.mutate(playbook)}>
                  <Unlink data-icon="inline-start" />
                  Remove
                </Button>
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

export function PlaybookDialog({
  value,
  agent,
  onClose,
}: {
  value: Editing
  /** Opened from this agent's page: a new skill is attached to it. */
  agent?: AgentId
  onClose: () => void
}) {
  return (
    <Dialog open={value !== null} onOpenChange={(open) => !open && onClose()}>
      <FormDialogContent>
        {value !== null && (
          <PlaybookForm
            key={typeof value === 'string' ? 'new' : 'id' in value ? value.id : value.name}
            value={value}
            agent={agent}
            onDone={onClose}
          />
        )}
      </FormDialogContent>
    </Dialog>
  )
}

/** What a run of some of the shop's tests costs, from the last run of all of them. */
function costOf(tests: number, all: number, allCost: number | null | undefined) {
  if (allCost == null || !all) return null
  const usd = (allCost * tests) / all
  return usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`
}

/** A skill's optional parts: hidden until filled or added, so a new skill is three fields. */
const EXTRAS = {
  checks: { title: 'Before it acts', add: 'Check first' },
  uses: { title: 'Knowledge it reads', add: 'Knowledge' },
  handOver: { title: 'Hand over when', add: 'Hand over' },
  tone: { title: 'Tone', add: 'Tone' },
} as const
type ExtraKey = keyof typeof EXTRAS

// The server's rules; enabled is kept as it is.
const playbookForm = playbookBody.pick({ name: true, trigger: true, instructions: true }).extend({ endsOn: z.string() })

export function PlaybookForm({
  value,
  agent,
  onDone,
  page,
}: {
  value: Exclude<Editing, null>
  agent?: AgentId
  onDone: () => void
  /** On the skill's own page: no dialog header, history lives in Versions, and Save names the next version. */
  page?: boolean
}) {
  const { agents: allAgents, nameOf } = useAgents()
  const { data: testRuns } = useQuery(testsAfterEditsQuery)
  const existing = typeof value === 'object' && 'id' in value ? value : undefined
  const [agents, setAgents] = useState<AgentId[]>(
    existing?.agents ?? (typeof value === 'object' ? value.agents : undefined) ?? [agent ?? 'sales'],
  )
  const [checks, setChecks] = useState<DraftCheck[]>(toDraft(existing?.checks ?? []))
  const savedExtras: SkillExtrasValue = {
    uses: existing?.uses ?? [],
    handOver: existing?.handOver ?? [],
    tone: existing?.tone ?? '',
  }
  const [extras, setExtras] = useState<SkillExtrasValue>(savedExtras)
  // Optional parts show once they hold something or the owner adds them.
  const [opened, setOpened] = useState<Set<ExtraKey>>(new Set())
  const skipCheck = useRef(false)
  // Opened from one agent's page: the other agents this skill reaches.
  const shared = agent && existing ? existing.agents.filter((a) => a !== agent) : []
  const start = typeof value === 'object' ? value : { name: '', trigger: '', instructions: '' }
  const { submit, broke, back, saveAnyway, save, check, allTests, testsFor } = useCheckedSkillSave({
    id: existing?.id,
    onSaved: (run) => {
      toast.success(
        run
          ? `${existing ? 'Saved' : 'Added'}. ${run.passed} of ${run.total} tests pass.`
          : existing
            ? 'Skill saved'
            : 'Skill added. The AI uses it from the next message.',
      )
      onDone()
    },
  })
  const enabled = existing?.enabled ?? true
  const tests = testsFor(agents)
  const extrasChanged = JSON.stringify(extras) !== JSON.stringify(savedExtras)
  /** New words (name, when, steps, its extra lines), or a new skill: what the AI follows changes. */
  const reworded = (w: { name: string; trigger: string; instructions: string }) =>
    !existing ||
    extrasChanged ||
    w.name.trim() !== existing.name ||
    w.trigger.trim() !== existing.trigger ||
    w.instructions.trim() !== existing.instructions
  const form = useAppForm({
    defaultValues: {
      name: start.name,
      trigger: start.trigger,
      instructions: start.instructions,
      endsOn: existing?.endsOn ?? '',
    },
    validators: { onChange: playbookForm },
    onSubmit: async ({ value }) => {
      const body = {
        name: value.name.trim(),
        trigger: value.trigger.trim(),
        instructions: value.instructions.trim(),
        enabled,
        agents,
        checks: fromDraft(checks),
        endsOn: value.endsOn || null,
        uses: extras.uses,
        handOver: extras.handOver.filter((l) => l.trim().length >= 3),
        tone: extras.tone.trim(),
      }
      const skip = skipCheck.current
      skipCheck.current = false
      // Checked before it goes live, when what the AI follows changes.
      await submit(body, { checked: !skip && reworded(body) })
    },
  })
  const words = useStore(form.store, (s) => s.values)
  // Compared by value: the Do editor tidies its text on load, which TanStack would count as an edit.
  const dirty =
    !existing ||
    reworded(words) ||
    words.endsOn !== (existing.endsOn ?? '') ||
    agents.join() !== existing.agents.join() ||
    JSON.stringify(fromDraft(checks)) !== JSON.stringify(existing.checks)
  const checking = enabled && tests.length > 0
  const filled: Record<ExtraKey, boolean> = {
    checks: checks.length > 0,
    uses: extras.uses.length > 0,
    handOver: extras.handOver.length > 0,
    tone: extras.tone.length > 0,
  }
  const shown = (k: ExtraKey) => filled[k] || opened.has(k)
  // Checked before the sales agent's actions, so only offered when it uses the skill.
  const extraKeys = (Object.keys(EXTRAS) as ExtraKey[]).filter((k) => k !== 'checks' || agents.includes('sales'))
  const clearExtra = (k: ExtraKey) => {
    if (k === 'checks') setChecks([])
    else setExtras((e) => ({ ...e, [k]: k === 'tone' ? '' : [] }))
    setOpened((s) => {
      const next = new Set(s)
      next.delete(k)
      return next
    })
  }
  const cost = costOf(tests.length, allTests.length, testRuns?.costUsd)

  if (broke) {
    const tests = <BrokenTests run={broke.run} saving={save.isPending} onSave={saveAnyway} onBack={back} page={page} />
    return page ? tests : <div className="overflow-y-auto p-5 sm:p-6">{tests}</div>
  }
  const Body = page ? 'div' : FormDialogBody
  const Footer = page ? 'div' : FormDialogFooter
  return (
    <form.AppForm>
      <form
        onSubmit={submitWith(form)}
        onKeyDown={(e) => {
          // ⌘Enter saves from anywhere in the form, as in Linear.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void form.handleSubmit()
          }
        }}
        noValidate
        className={cn('flex flex-col', page ? 'gap-5' : 'min-h-0 flex-1')}
      >
        {!page && (
          <FormDialogHeader
            title={existing ? 'Edit skill' : 'New skill'}
            description={
              shared.length
                ? `Also used by ${shared.map(nameOf).join(' and ')}. Changes apply there too.`
                : 'What the AI does in one situation, written like you’d brief a new shop assistant.'
            }
          />
        )}
        <Body className="flex flex-col gap-5">
          <form.AppField name="name">
            {(field) => <field.TextField label="Name" maxLength={80} placeholder="e.g. Wholesale enquiry" />}
          </form.AppField>
          <form.AppField name="trigger">
            {(field) => (
              <field.TextareaField
                label="When"
                className="[&_textarea]:min-h-16"
                maxLength={500}
                placeholder="The customer asks about wholesale or ordering more than 10 pieces."
              />
            )}
          </form.AppField>
          <form.AppField name="instructions">
            {(field) => (
              <field.MarkdownField
                label="Do"
                minRows={page ? 7 : 10}
                placeholder="Ask quantity and deadline, add the label wholesale, assign to Alex, and tell them prices come today."
                description="It can label the chat, assign a teammate, leave a note, plan a follow-up, send a payment link or hand over."
              />
            )}
          </form.AppField>
          {extraKeys
            .filter((k) => shown(k))
            .map((k) => (
              <section
                key={k}
                aria-label={EXTRAS[k].title}
                className="flex flex-col gap-2.5 rounded-[10px] border p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-medium text-foreground">{EXTRAS[k].title}</h3>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="size-6 text-muted-foreground"
                    aria-label={`Remove ${EXTRAS[k].title}`}
                    onClick={() => clearExtra(k)}
                  >
                    <X />
                  </Button>
                </div>
                {k === 'checks' && <SkillChecks value={checks} onChange={setChecks} skill={words} />}
                {k === 'uses' && <SkillUses value={extras} onChange={setExtras} />}
                {k === 'handOver' && <SkillHandOver value={extras} onChange={setExtras} />}
                {k === 'tone' && <SkillTone value={extras} onChange={setExtras} />}
              </section>
            ))}
          {extraKeys.some((k) => !shown(k)) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {extraKeys
                .filter((k) => !shown(k))
                .map((k) => (
                  <Button
                    key={k}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full text-muted-foreground"
                    onClick={() => setOpened((s) => new Set(s).add(k))}
                  >
                    <Plus data-icon="inline-start" />
                    {EXTRAS[k].add}
                  </Button>
                ))}
            </div>
          )}
          {/* Who uses it and until when: a row of properties, as in Linear. */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-muted-foreground">Used by</span>
              <MultiSelect
                label="Used by"
                options={allAgents.map((a) => ({
                  value: a.id,
                  label: nameOf(a.id),
                  icon: <AgentAvatar agentKey={a.id} icon={a.icon} size="sm" />,
                }))}
                value={agents}
                onChange={setAgents}
                placeholder="No agent yet"
                search="Search agents"
                empty="No agent with that name"
                className="min-w-40"
              />
            </div>
            <form.Field name="endsOn">
              {(field) => (
                <div className="flex items-center gap-2">
                  <label htmlFor="skill-until" className="shrink-0 text-muted-foreground">
                    Until
                  </label>
                  <Input
                    id="skill-until"
                    type="date"
                    min={today()}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    className="h-8 w-36 text-[13px] data-[empty=true]:text-muted-foreground"
                    data-empty={!field.state.value}
                  />
                  {!field.state.value && <span className="text-xs text-muted-foreground">Always on</span>}
                </div>
              )}
            </form.Field>
          </div>
          {existing && !page && <SkillHistory playbookId={existing.id} canEdit onRestored={onDone} />}
          <form.FormError error={save.error ?? check.error} />
        </Body>
        <Footer className={cn(page && 'flex flex-wrap items-center justify-end gap-2 border-t pt-4')}>
          {checking && reworded(words) && (
            <p className="me-auto text-xs text-muted-foreground">
              {check.isPending
                ? `Checking with ${tests.length} ${tests.length === 1 ? 'test' : 'tests'}…`
                : `Runs ${tests.length} ${tests.length === 1 ? 'test' : 'tests'} first${cost ? ` (${cost})` : ''}`}
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={page && !dirty}
            onClick={() => {
              if (!page) return onDone()
              form.reset()
              setExtras(savedExtras)
              setAgents(existing?.agents ?? agents)
              setChecks(toDraft(existing?.checks ?? []))
            }}
          >
            {page ? 'Discard' : 'Cancel'}
          </Button>
          {checking && (
            <Button
              type="button"
              variant="outline"
              disabled={!reworded(words) || check.isPending || save.isPending}
              onClick={() => {
                skipCheck.current = true
                void form.handleSubmit()
              }}
            >
              Save without checking
            </Button>
          )}
          <form.SubmitButton disabled={page && !dirty}>
            {!existing ? 'Add skill' : page && reworded(words) ? `Save as v${existing.version + 1}` : 'Save'}
          </form.SubmitButton>
        </Footer>
      </form>
    </form.AppForm>
  )
}

/** Pick skills from the library to attach to this agent. */
export function AttachDialog({
  open,
  onOpenChange,
  agent,
  skills,
  onNew,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  agent: AgentId
  skills: Playbook[]
  /** The skill they need isn't there: write it in the library, attached to this agent. */
  onNew: () => void
}) {
  const queryClient = useQueryClient()
  const attach = useMutation({
    mutationFn: (p: Playbook) => savePlaybook({ ...p, agents: [...p.agents, agent] }, p.id),
    onSuccess: (_, p) => {
      toast.success(`${p.name} attached`)
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Attach a skill</DialogTitle>
          <DialogDescription>
            From your library. It’s the same skill everywhere; an edit applies to every agent.
          </DialogDescription>
        </DialogHeader>
        {skills.length === 0 && (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-muted-foreground">
            Every skill in the library is already attached.
          </p>
        )}
        <div
          className={cn(
            'flex max-h-96 flex-col divide-y overflow-y-auto rounded-xl border',
            !skills.length && 'hidden',
          )}
        >
          {skills.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium text-foreground">{p.name}</span>
                <span className="line-clamp-1 text-xs text-muted-foreground">When: {p.trigger}</span>
              </span>
              <Button size="sm" variant="outline" disabled={attach.isPending} onClick={() => attach.mutate(p)}>
                Attach
              </Button>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onNew}>
            <Plus data-icon="inline-start" />
            New skill in library
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
