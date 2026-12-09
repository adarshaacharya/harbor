import { type AgentSummary, formatUsd, type Playbook } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AttachDialog, PlaybookDialog } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import { playbooksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { LimitValue, ModelValue } from './settings'

/**
 * Every agent's page, on one screen (Manifest's agent card): what shapes it down the left, and a chat beside it on the
 * right to try it as you change it (Try it for agents that talk to customers, a chat with it for the team's). On
 * phones the chat opens from a button instead.
 */
export function AgentScreen({
  agent,
  identity,
  actions,
  aside,
  children,
}: {
  agent: AgentSummary
  /** The name and job, editable for agents the owner made. */
  identity: ReactNode
  actions: ReactNode
  aside: { label: string; content: ReactNode }
  children: ReactNode
}) {
  const [asideOpen, setAsideOpen] = useState(false)
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader title={agent.name} back={{ to: '/agents', label: 'Agents' }} actions={actions} />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-3xl flex-col gap-8 px-4 pt-5 pb-16 md:px-6">
            <div className="flex items-start gap-3">
              <AgentAvatar agentKey={agent.id} icon={agent.icon} size="xl" working={agent.working && !agent.paused} />
              <div className="min-w-0 flex-1">{identity}</div>
              <Button size="sm" variant="outline" className="lg:hidden" onClick={() => setAsideOpen(true)}>
                {aside.label}
              </Button>
            </div>
            {children}
          </div>
        </div>
        <aside aria-label={aside.label} className="hidden w-[380px] shrink-0 flex-col border-s bg-sidebar/40 lg:flex">
          <div className="flex h-11 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
            {aside.label}
          </div>
          {aside.content}
        </aside>
      </div>
      <Sheet open={asideOpen} onOpenChange={setAsideOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md lg:hidden">
          <SheetHeader className="border-b px-4 py-3.5">
            <SheetTitle className="pe-8">{aside.label}</SheetTitle>
            <SheetDescription className="sr-only">{agent.name}</SheetDescription>
          </SheetHeader>
          {asideOpen && aside.content}
        </SheetContent>
      </Sheet>
    </div>
  )
}

/** The name and job of a built-in agent, which can't be renamed. */
export function FixedIdentity({ agent, end }: { agent: AgentSummary; end?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-1">
      <h1 className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.01em] text-foreground">
        {agent.name}
        {end}
      </h1>
      <p className="text-pretty text-muted-foreground">
        {agent.job}
        {agent.where && <span> · {agent.where}</span>}
      </p>
    </div>
  )
}

/** Memory, Activity, Practice: opened beside the page instead of as tabs. */
export function SidePanel({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-3.5">
          <SheetTitle className="pe-8 text-[15px]">{title}</SheetTitle>
          <SheetDescription className="sr-only">{title}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{open && children}</div>
      </SheetContent>
    </Sheet>
  )
}

/** A section of an agent's page: a title, an optional quiet note beside it, and what it holds. */
export function Part({
  title,
  note,
  action,
  children,
}: {
  title: string
  note?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-foreground">
          {title}
          {note && <span className="font-normal text-muted-foreground"> · {note}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** The skills it follows, each a link to the library, and attaching one (or writing a new one for it). */
export function AgentSkills({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const skills = playbooks.filter((p) => p.agents.includes(agent.id))
  const others = playbooks.filter((p) => !p.agents.includes(agent.id))
  const [attaching, setAttaching] = useState(false)
  const [editing, setEditing] = useState<Playbook | 'new' | null>(null)
  const [all, setAll] = useState(false)
  const shown = all ? skills : skills.slice(0, 6)
  return (
    <Part
      title="Skills"
      note={skills.length ? String(skills.length) : undefined}
      action={
        canEdit && (
          <Button size="sm" variant="ghost" onClick={() => setAttaching(true)}>
            <Plus data-icon="inline-start" />
            Attach
          </Button>
        )
      }
    >
      {skills.length ? (
        <ul className="divide-y rounded-[10px] border">
          {shown.map((p) => (
            <li key={p.id}>
              <Link
                to="/agents/skills/$skillId"
                params={{ skillId: p.id }}
                className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50"
              >
                <span
                  className={cn(
                    'shrink-0 font-medium text-foreground',
                    !p.enabled && 'text-muted-foreground line-through',
                  )}
                >
                  {p.name}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.trigger}</span>
              </Link>
            </li>
          ))}
          {skills.length > shown.length && (
            <li>
              <button
                type="button"
                onClick={() => setAll(true)}
                className="w-full px-3 py-2.5 text-start text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              >
                {skills.length - shown.length} more
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="text-muted-foreground">None yet.</p>
      )}
      <PlaybookDialog value={editing} agent={agent.id} onClose={() => setEditing(null)} />
      <AttachDialog
        open={attaching}
        onOpenChange={setAttaching}
        agent={agent.id}
        skills={others}
        onNew={() => {
          setAttaching(false)
          setEditing('new')
        }}
      />
    </Part>
  )
}

/**
 * Its model (and for the team's agents, the cheaper one jobs run on), what it cost this month, its own limit, and the
 * shop's rules it was made from.
 */
export function Details({ agent }: { agent: AgentSummary }) {
  const cap = agent.monthlyLimitUsd ?? agent.shopLimitUsd
  return (
    <Part title="Model and cost">
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2.5 rounded-[10px] border p-3.5">
        <dt className="text-muted-foreground">Model</dt>
        <dd className="min-w-0">
          <ModelValue agent={agent} field="model" />
        </dd>
        {agent.kind === 'owner' && (
          <>
            <dt className="text-muted-foreground">Job model</dt>
            <dd className="min-w-0">
              <ModelValue agent={agent} field="cheapModel" />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">This month</dt>
        <dd className="text-foreground tabular-nums">
          {formatUsd(agent.costUsd)}
          {cap !== null && (
            <span className="text-muted-foreground">
              {' '}
              of {agent.monthlyLimitUsd !== null ? 'its' : 'the shop’s'} {formatUsd(cap)}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">Limit</dt>
        <dd className="min-w-0">
          <LimitValue agent={agent} />
        </dd>
        {agent.madeFrom && (
          <>
            <dt className="text-muted-foreground">Made from</dt>
            <dd className="min-w-0 truncate">
              <Link to="/agents" search={{ tab: 'knowledge' }} className="text-foreground hover:underline">
                {agent.madeFrom.title}
              </Link>
            </dd>
          </>
        )}
      </dl>
    </Part>
  )
}
