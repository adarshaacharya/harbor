import { type AgentId, type Playbook, type PlaybookBody, playbookBody, SKILL_CHECK_ACTIONS } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Link2, MoreHorizontal, Pencil, Plus, Trash2, Unlink, Workflow } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAgents } from '@/features/agents/use-agents'
import { useAbility } from '@/hooks/use-ability'
import { deletePlaybook, playbooksQuery, savePlaybook, testsAfterEditsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { endsText, today } from '../components/ends'
import { LearnedTag, useLearned } from '../components/learned-tag'
import { useCheckedSkillSave } from './checked-save'
import { type DraftCheck, fromDraft, SkillChecks, toDraft } from './checks'
import { SkillExtras, type SkillExtrasValue } from './extras'
import { SkillHistory } from './history'
import { useSkillFile } from './skill-file'
import { BrokenTests } from './test-check'

/** A starting point: the words, and the agents it's for when not the sales agent. */
type Example = Pick<PlaybookBody, 'name' | 'trigger' | 'instructions'> & { agents?: AgentId[] }

/** Starting points; the owner edits names to match their own team. */
const EXAMPLES: Example[] = [
  {
    name: 'Bargaining',
    trigger: 'The customer asks for a lower price, a discount, or a better deal on an item.',
    instructions:
      'Thank them and stay friendly. Come down in small steps, about 5% at a time, and ask for the order with each step. Before cutting the price, offer 2 for a better price or a matching item. If they keep pushing after two steps, say it is your best price. Never go lower for rude customers.',
  },
  {
    name: 'Wholesale enquiry',
    trigger: 'The customer asks about wholesale, bulk prices, or ordering more than 10 pieces.',
    instructions:
      'Ask how many pieces, which products and by when they need them. Add the label "wholesale". Leave a team note with the details and mention the owner. Tell the customer a teammate will send wholesale prices today.',
  },
  {
    name: 'When to call a person',
    trigger: 'The customer is upset, complains, has a money problem, or the chat needs someone from the shop.',
    instructions:
      'Upset or complaining: apologise once, ask what happened and try to sort it out yourself. Hand over if they are still unhappy after that, if it is about money (charged twice, never arrived, refund outside a return), or if they ask for a person.',
  },
  {
    name: 'Complaint',
    trigger: 'The customer is unhappy with the service, a late delivery or how they were treated.',
    instructions:
      'Apologise once and ask what happened. Add the label "complaint". Hand over to a human with a one-line summary. Do not promise refunds yourself.',
  },
  {
    name: 'Follow-ups',
    trigger: 'A customer went quiet after a payment link, while choosing, or before confirming an order.',
    instructions:
      'Remind them once, the next day, in one short friendly line. After a payment link, remind once after 6 hours. Never remind after they say no thanks, after a complaint, or when a teammate has the chat.',
  },
  {
    name: 'Orders',
    trigger: 'A customer has placed an order, wants to cancel or change one, or says it arrived.',
    instructions:
      '1. Orders under NPR 5,000 for items in stock: confirm them straight away with confirm-order.\n2. Bigger orders wait for the team.\n3. Cancel if the customer asks before it is sent; once sent, hand over.\n4. When they say it arrived, mark it delivered.',
  },
  {
    name: 'Returns and exchanges',
    trigger: 'The customer wants to return, exchange or replace something they bought, or it arrived damaged or wrong.',
    instructions:
      '1. Check the order with check-return.\n2. Returns within 7 days of delivery, unworn with tags on. Sale items are final.\n3. Size or colour swaps are free; the customer sends the item back.\n4. Damaged or wrong item: ask for a photo, then offer a replacement or money back.\n5. Start the return with start-return. The owner refunds; never say the money is sent.',
  },
  {
    name: 'Big order',
    trigger: 'An order you place totals more than NPR 10,000.',
    instructions:
      'After placing it, leave a team note mentioning the owner so they confirm it quickly, and add the label "vip".',
  },
  {
    name: 'Choosing a courier',
    agents: ['assistant'],
    trigger: 'Choosing which courier sends an order.',
    instructions:
      'Inside the valley, Pathao. Outside, whichever delivered more of our parcels to that town; if they are close, the cheaper one. Cash on delivery over NPR 5,000: the courier with fewer parcels coming back.',
  },
  {
    name: 'Out of stock request',
    trigger: 'The customer wants a product or size that is out of stock.',
    instructions:
      'Suggest the closest in-stock options. If they still want the original, add the label "restock-request", note the product and size in a team note, and schedule a follow-up in 3 days to check in.',
  },
]

/**
 * Skills: with `agent`, the ones that agent uses (attach more from the library, or remove); without, the whole
 * library, each showing which agents use it.
 */
export function SettingsPlaybooks({ agent, openSkill }: { agent?: AgentId; openSkill?: string } = {}) {
  const { data: all = [], isPending } = useQuery(playbooksQuery)
  const navigate = useNavigate()
  const items = agent ? all.filter((p) => p.agents.includes(agent)) : all
  const learned = useLearned('playbookId')
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<Editing>(null)
  const [attaching, setAttaching] = useState(false)
  const skillFile = useSkillFile()
  // On an agent's page a skill opens read-only; a skill is edited on its own page.
  const [viewing, setViewing] = useState<Playbook | null>(null)
  const open = (p: Playbook) => void navigate({ to: '/agents/skills/$skillId', params: { skillId: p.id } })
  // Old links (?skill=) open the skill's page.
  const linked = openSkill ? all.find((p) => p.id === openSkill) : undefined
  useEffect(() => {
    if (linked) void navigate({ to: '/agents/skills/$skillId', params: { skillId: linked.id }, replace: true })
  }, [linked, navigate])
  const closeEditor = () => setEditing(null)
  const unused = EXAMPLES.filter((e) => !all.some((p) => p.name.toLowerCase() === e.name.toLowerCase()))
  const others = agent ? all.filter((p) => !p.agents.includes(agent)) : []
  const list = items.length > 0 && (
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

  return (
    <ContentSection
      desc={
        agent
          ? 'The skills this agent uses. It follows the one that fits.'
          : 'Know-how any agent can use, step by step. Attach a skill to the agents that need it.'
      }
      action={
        canEdit &&
        // An agent attaches skills; the library is where they are written.
        (agent ? (
          <Button onClick={() => setAttaching(true)} className="max-md:h-10">
            <Link2 data-icon="inline-start" />
            Attach skill
          </Button>
        ) : (
          <div className="flex gap-2">
            {skillFile.button}
            <Button onClick={() => setEditing('new')} className="max-md:h-10">
              <Plus data-icon="inline-start" />
              New skill
            </Button>
          </div>
        ))
      }
    >
      {isPending && <Skeleton className="h-40" />}
      {/* A skill file dropped on the list is added too (the whole library only). */}
      {canEdit && !agent ? skillFile.drop(list) : list}
      {!isPending && agent && items.length === 0 && (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
          No skills yet. Attach one from the library.
        </p>
      )}
      {/* Ideas to start from live in the library, where skills are written. */}
      {!isPending && canEdit && unused.length > 0 && !agent && (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold text-foreground">
            {items.length ? 'More ideas' : 'Start from an example'}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {unused.map((e) => (
              <button
                key={e.name}
                type="button"
                onClick={() => setEditing(e)}
                className="flex flex-col gap-1 rounded-xl border border-dashed px-3.5 py-3 text-start transition-colors hover:bg-accent"
              >
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Plus className="size-3.5 text-muted-foreground" />
                  {e.name}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">When: {e.trigger}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <PlaybookDialog value={editing} agent={agent} onClose={closeEditor} />
      {agent && <SkillSheet playbook={viewing} agent={agent} canEdit={canEdit} onClose={() => setViewing(null)} />}
      {agent && (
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
      )}
    </ContentSection>
  )
}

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
  /** Shown on this agent's page: offers "Remove from this agent". */
  agent?: AgentId
}) {
  const queryClient = useQueryClient()
  const { nameOf } = useAgents()
  const refetch = () => void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => savePlaybook({ ...playbook, enabled }, playbook.id),
    onSuccess: refetch,
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deletePlaybook(playbook.id),
    onSuccess: () => {
      toast.success(`Deleted ${playbook.name}`)
      refetch()
    },
  })
  const detach = useMutation({
    mutationFn: () => savePlaybook({ ...playbook, agents: playbook.agents.filter((a) => a !== agent) }, playbook.id),
    onSuccess: () => {
      toast.success(`Removed ${playbook.name} from this agent; it stays in the library`)
      refetch()
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : playbook.enabled
  const inUse = enabled && !playbook.ended
  const checkCount = playbook.checks.reduce((n, c) => n + c.needs.length, 0)
  const ends = endsText(playbook)

  return (
    <div className={cn('flex items-start gap-3 border-b px-4 py-3.5 last:border-b-0', !inUse && 'bg-muted/40')}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Workflow className="size-4" />
      </span>
      <button
        type="button"
        onClick={onEdit}
        // On an agent's page a click shows the skill; it's edited in the library.
        disabled={!agent && !canEdit}
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-start disabled:cursor-default"
      >
        <span
          className={cn('flex items-center gap-2 font-medium', inUse ? 'text-foreground' : 'text-muted-foreground')}
        >
          {playbook.name}
          {playbook.ended && <Badge variant="outline">Ended</Badge>}
        </span>
        <span className="line-clamp-2 text-xs text-muted-foreground">When: {playbook.trigger}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {playbook.runs.total
            ? `Followed ${playbook.runs.last7d} times this week · last ${formatDistanceToNowStrict(new Date(playbook.runs.lastAt ?? Date.now()), { addSuffix: true })}`
            : 'Not used yet'}
          {checkCount > 0 && ` · ${checkCount} ${checkCount === 1 ? 'check' : 'checks'}`}
          {ends && ` · ${ends}`}
          {!agent && (
            <>
              {' · '}
              {playbook.agents.length ? playbook.agents.map(nameOf).join(', ') : 'No agent uses it'}
            </>
          )}
        </span>
      </button>
      {learned !== undefined && <LearnedTag chat={learned} />}
      {/* On/off is for every agent, so it lives in the library; an agent page removes it from that agent. */}
      {!agent && (
        <Switch
          aria-label={`Use ${playbook.name}`}
          checked={enabled}
          disabled={!canEdit || toggle.isPending}
          onCheckedChange={(on) => toggle.mutate(on)}
        />
      )}
      {agent && !enabled && <span className="text-xs text-muted-foreground">Off for all agents</span>}
      {canEdit && agent && (
        <Button size="sm" variant="ghost" disabled={detach.isPending} onClick={() => detach.mutate()}>
          <Unlink data-icon="inline-start" />
          Remove
        </Button>
      )}
      {canEdit && !agent && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Actions for ${playbook.name}`}
              className="size-7 text-muted-foreground"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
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
              <SheetDescription>When: {playbook.trigger}</SheetDescription>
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
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {value !== null && (
          <PlaybookForm
            key={typeof value === 'string' ? 'new' : 'id' in value ? value.id : value.name}
            value={value}
            agent={agent}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** What a run of some of the shop's tests costs, from the last run of all of them. */
function costOf(tests: number, all: number, allCost: number | null | undefined) {
  if (allCost == null || !all) return null
  const usd = (allCost * tests) / all
  return usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`
}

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
  const formDirty = useStore(form.store, (s) => s.isDirty)
  const dirty =
    !existing ||
    formDirty ||
    extrasChanged ||
    agents.join() !== existing.agents.join() ||
    JSON.stringify(fromDraft(checks)) !== JSON.stringify(existing.checks)
  const checking = enabled && tests.length > 0
  const cost = costOf(tests.length, allTests.length, testRuns?.costUsd)

  if (broke)
    return <BrokenTests run={broke.run} saving={save.isPending} onSave={saveAnyway} onBack={back} page={page} />
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        {!page && (
          <DialogHeader>
            <DialogTitle>{existing ? 'Edit skill' : 'New skill'}</DialogTitle>
            <DialogDescription>
              {shared.length
                ? `Also used by ${shared.map(nameOf).join(' and ')}. Changes apply there too.`
                : 'Write it like you would brief a new shop assistant.'}
            </DialogDescription>
          </DialogHeader>
        )}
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
              minRows={4}
              placeholder="Ask quantity and deadline, add the label wholesale, assign to Ram, and tell them prices come today."
              description="The AI can label the chat, assign it to a teammate by name, leave a team note or @mention someone, plan a follow-up, send a payment link, or hand over to a person."
            />
          )}
        </form.AppField>
        <form.AppField name="endsOn">
          {(field) => (
            <field.TextField
              label="Until"
              type="date"
              min={today()}
              className="[&_input]:w-44"
              description="Optional. The AI stops using it after this day."
            />
          )}
        </form.AppField>
        <fieldset className="flex flex-col gap-2">
          <legend className="pb-1.5 text-sm font-medium text-foreground">Used by</legend>
          {allAgents.map(({ id: a }) => (
            <div key={a} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`skill-agent-${a}`}
                checked={agents.includes(a)}
                onCheckedChange={(on) => setAgents((list) => (on ? [...list, a] : list.filter((x) => x !== a)))}
              />
              <label htmlFor={`skill-agent-${a}`}>{nameOf(a)}</label>
            </div>
          ))}
        </fieldset>
        {/* Checked before the sales agent's actions, so only offered when it uses the skill. */}
        {agents.includes('sales') && <SkillChecks value={checks} onChange={setChecks} skill={words} />}
        <SkillExtras value={extras} onChange={setExtras} />
        {existing && !page && <SkillHistory playbookId={existing.id} canEdit onRestored={onDone} />}
        <form.FormError error={save.error ?? check.error} />
        {checking && reworded(words) && (
          <p className="text-xs text-muted-foreground">
            {check.isPending
              ? `Checking with ${tests.length} ${tests.length === 1 ? 'test' : 'tests'}…`
              : `Checked with ${tests.length} ${tests.length === 1 ? 'test' : 'tests'} before saving${cost ? ` (${cost})` : ''}.`}
          </p>
        )}
        <div className={cn('flex flex-wrap justify-end gap-2', !page && 'max-sm:flex-col-reverse')}>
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
        </div>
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
