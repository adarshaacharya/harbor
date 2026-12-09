import { type AgentId, chatIssueLabel, type Playbook, pct, type TestChat } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { PlaybookForm } from '@/features/settings/playbooks'
import { SkillHistory } from '@/features/settings/playbooks/history'
import { CopyToShop } from '@/features/shops/copy-to-shop'
import { useAbility } from '@/hooks/use-ability'
import {
  agentsQuery,
  artifactsQuery,
  createArtifact,
  inspectorQuery,
  playbooksQuery,
  playbookVersionsQuery,
  savePlaybook,
  skillFileLink,
  testChatsQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SidePanel } from './agent-screen'
import { PlaygroundChat } from './playground'
import { AskSkillChange, SkillChangesWaiting } from './skill-changes'
import { useAgents } from './use-agents'

/**
 * A skill on its own page (Manifest's skill card): its version and who approved it, how it's doing (right answers
 * from the Inspector, how often it's followed, its tests, chats that need a look), its words to edit, and Try it.
 */
export function SkillPage({ skillId }: { skillId: string }) {
  const { data: skills } = useQuery(playbooksQuery)
  const skill = skills?.find((p) => p.id === skillId)
  if (!skills) return <Skeleton className="m-6 h-96 max-w-3xl" />
  if (!skill)
    return (
      <div className="flex flex-col gap-3 p-6 text-[13px]">
        <p className="text-muted-foreground">This skill was deleted.</p>
        <Button asChild variant="outline" className="w-fit">
          <Link to="/agents" search={{ tab: 'skills' }}>
            All skills
          </Link>
        </Button>
      </div>
    )
  return <SkillScreen skill={skill} />
}

function SkillScreen({ skill }: { skill: Playbook }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const queryClient = useQueryClient()
  const { nameOf } = useAgents()
  const { data: agents = [] } = useQuery(agentsQuery)
  const [versions, setVersions] = useState(false)
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => savePlaybook({ ...skill, enabled }, skill.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  // Try it as the agent that uses it: a customer agent of the owner's, else the sales agent.
  const tryAs = skill.agents.find((a) => agents.some((x) => x.id === a && x.kind === 'customer'))
  const enabled = toggle.isPending ? Boolean(toggle.variables) : skill.enabled
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title={skill.name}
        back={{ to: '/agents', label: 'Skills', search: { tab: 'skills' } }}
        actions={
          <>
            <span className="text-xs text-muted-foreground max-md:hidden">
              {skill.agents.length ? skill.agents.map(nameOf).join(', ') : 'No agent uses it'}
            </span>
            <Switch
              aria-label={`Use ${skill.name}`}
              checked={enabled}
              disabled={!canEdit || toggle.isPending}
              onCheckedChange={(on) => toggle.mutate(on)}
            />
            <Button size="sm" variant="outline" onClick={() => setVersions(true)}>
              Versions
            </Button>
            {canEdit && <CopyToShop kind="skill" id={skill.id} />}
            <Button asChild size="sm" variant="outline">
              <a href={skillFileLink(skill.id)} download>
                <Download data-icon="inline-start" />
                Download
              </a>
            </Button>
          </>
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-3xl flex-col gap-7 px-4 pt-5 pb-16 md:px-6">
            {/* The name is in the bar above and in its field below; here, which version and who saved it. */}
            <div className="flex items-center gap-2">
              <span className="rounded-[5px] bg-muted px-1.5 font-mono text-[11px] font-medium text-foreground">
                v{skill.version}
              </span>
              <span className="text-muted-foreground">{savedLine(skill)}</span>
            </div>
            {skill.needsTests && (
              <div className="flex items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5">
                {toggle.isPending ? <Spinner /> : <span className="size-1.5 shrink-0 rounded-full bg-warning" />}
                <span className="text-foreground">
                  {toggle.isPending ? 'Running its tests…' : 'Off until its tests pass.'}
                </span>
                <span className="min-w-0 truncate text-muted-foreground">
                  Added from {skill.importedFrom}. Turning it on runs them first.
                </span>
              </div>
            )}
            <SkillNumbers skill={skill} />
            {canEdit && <SkillChangesWaiting skill={skill} />}
            {canEdit ? (
              <PlaybookForm key={`${skill.id}:${skill.version}`} value={skill} page onDone={() => {}} />
            ) : (
              <AskSkillChange key={`${skill.id}:${skill.version}`} skill={skill} />
            )}
            <SkillArtifact skill={skill} canEdit={canEdit} />
            <SkillFlags skill={skill} />
            <SkillTests skill={skill} />
          </div>
        </div>
        <aside aria-label="Try it" className="hidden w-[380px] shrink-0 flex-col border-s bg-sidebar/40 lg:flex">
          <div className="flex h-11 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
            Try it
          </div>
          <PlaygroundChat agentKey={tryAs as AgentId | undefined} />
        </aside>
      </div>
      <SidePanel open={versions} onOpenChange={setVersions} title="Versions">
        <SkillHistory playbookId={skill.id} canEdit={canEdit} />
        <OneVersion skillId={skill.id} />
      </SidePanel>
    </div>
  )
}

/** Who saved the version in use, as the owner reads it. */
function savedLine(skill: Playbook) {
  const by = skill.savedBy
  if (!by) return 'Not changed yet'
  const when = formatDistanceToNowStrict(new Date(by.at), { addSuffix: true })
  if (by.ai) return by.name ? `Learned by the AI · approved by ${by.name} · ${when}` : `Learned by the AI · ${when}`
  return by.name ? `Saved by ${by.name} · ${when}` : `Added ${when}`
}

/** Right answers (with the change since the last version), followed, tests, and chats that need a look. */
function SkillNumbers({ skill }: { skill: Playbook }) {
  const { data: report } = useQuery(inspectorQuery(30, skill.id))
  const { data: versions = [] } = useQuery(playbookVersionsQuery(skill.id))
  const { data: tests = [] } = useQuery(testChatsQuery)
  const own = tests.filter((t) => t.playbookId === skill.id)
  const passing = own.filter((t) => t.last?.passed).length
  const right = report ? pct(report.right, report.checked) : null
  const [now, before] = versions
  const change =
    now?.checked && before?.checked
      ? Math.round((now.right / now.checked) * 100) - Math.round((before.right / before.checked) * 100)
      : null
  const cells = [
    {
      label: 'Right answers',
      value: right === null ? '–' : `${right}%`,
      extra:
        change !== null && change !== 0 ? (
          <span className={cn('ms-1.5 text-xs font-medium', change > 0 ? 'text-success' : 'text-destructive')}>
            {change > 0 ? `+${change}` : `−${Math.abs(change)}`} since v{before?.version}
          </span>
        ) : null,
      note: report?.checked ? `From ${report.checked} chats checked` : 'No chats checked yet',
    },
    { label: 'Followed', value: String(skill.runs.last7d), note: 'This week' },
    {
      label: 'Tests',
      value: own.length ? `${passing}/${own.length}` : '–',
      note: own.length ? 'Run when you save' : 'Uses its agents’ tests',
    },
    { label: 'Need a look', value: String(report?.open ?? 0), note: 'From the Inspector' },
  ]
  return (
    <section aria-label="How it’s doing" className="grid grid-cols-2 rounded-[10px] border sm:grid-cols-4">
      {cells.map((c, i) => (
        <div key={c.label} className={cn('flex flex-col px-3.5 py-2.5', i > 0 && 'sm:border-s', i % 2 && 'border-s')}>
          <span className="text-xs text-muted-foreground">{c.label}</span>
          <span className="text-[20px] font-medium tracking-[-0.02em] text-foreground tabular-nums">
            {c.value}
            {c.extra}
          </span>
          <span className="text-xs text-muted-foreground">{c.note}</span>
        </div>
      ))}
    </section>
  )
}

/** The Inspector's flagged chats where the AI followed this skill, waiting ones first. */
function SkillFlags({ skill }: { skill: Playbook }) {
  const { data: report } = useQuery(inspectorQuery(30, skill.id))
  const flags = (report?.flags ?? []).filter((f) => f.verdict === null).slice(0, 5)
  if (!flags.length) return null
  return (
    <section aria-label="Need a look" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-foreground">
          Need a look <span className="font-normal text-muted-foreground">· chats that followed it</span>
        </h2>
        <Button asChild size="sm" variant="ghost">
          <Link to="/inspector">Open the Inspector</Link>
        </Button>
      </div>
      <ul className="flex flex-col rounded-[10px] border">
        {flags.map((f) => {
          const issue = f.issues[0]
          return (
            <li key={f.id} className="flex flex-col gap-1 border-t px-3.5 py-2.5 first:border-t-0">
              <div className="flex items-center gap-2">
                {issue && (
                  <span className="rounded-[5px] bg-destructive/10 px-1.5 text-xs font-medium text-destructive">
                    {chatIssueLabel[issue.kind]}
                  </span>
                )}
                <Link
                  to="/inbox/$conversationId"
                  params={{ conversationId: f.conversationId }}
                  className="text-xs text-muted-foreground hover:underline"
                >
                  Chat with {f.customer ?? 'a customer'}
                </Link>
              </div>
              {issue?.replyText && <q className="text-foreground">{issue.replyText}</q>}
              <span className="text-xs text-muted-foreground">{issue?.problem ?? f.summary}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The tests that belong to it, with their last result; they run first when it's saved. */
function SkillTests({ skill }: { skill: Playbook }) {
  const { data: tests = [] } = useQuery(testChatsQuery)
  const own = tests.filter((t) => t.playbookId === skill.id)
  const [all, setAll] = useState(false)
  if (!own.length) return null
  const shown = all ? own : own.slice(0, 5)
  return (
    <section aria-label="Tests" className="flex flex-col gap-2.5">
      <h2 className="font-semibold text-foreground">
        Tests <span className="font-normal text-muted-foreground">· {own.length}, run when you save</span>
      </h2>
      <ul className="flex flex-col rounded-[10px] border">
        {shown.map((t) => (
          <li key={t.id} className="flex items-center gap-2.5 border-t px-3.5 py-2 first:border-t-0">
            <Result test={t} />
            <span className="min-w-0 flex-1 truncate text-foreground">{t.name}</span>
            <span className="shrink-0 truncate text-xs text-muted-foreground">{t.expect}</span>
          </li>
        ))}
        {own.length > 5 && !all && (
          <li className="border-t">
            <button
              type="button"
              className="w-full px-3.5 py-2 text-start text-muted-foreground"
              onClick={() => setAll(true)}
            >
              + {own.length - 5} more
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}

function Result({ test }: { test: TestChat }) {
  if (!test.last) return <span className="rounded-[5px] bg-muted px-1.5 text-xs text-muted-foreground">Not run</span>
  return test.last.passed ? (
    <span className="rounded-[5px] bg-success/10 px-1.5 text-xs font-medium text-success">Pass</span>
  ) : (
    <span className="rounded-[5px] bg-destructive/10 px-1.5 text-xs font-medium text-destructive">Fail</span>
  )
}

/** Versions with a single entry: History lists two or more. */
function OneVersion({ skillId }: { skillId: string }) {
  const { data: versions } = useQuery(playbookVersionsQuery(skillId))
  if (!versions || versions.length > 1) return null
  return <p className="text-muted-foreground">One version so far. Each save adds one.</p>
}

/** The artifact made from this skill (customers tap through it), or making one from its words. */
function SkillArtifact({ skill, canEdit }: { skill: Playbook; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { data } = useQuery(artifactsQuery)
  const made = data?.artifacts.find((a) => a.skill?.id === skill.id)
  const make = useMutation({
    mutationFn: () => createArtifact({ playbookId: skill.id }),
    onSuccess: (a) => {
      void queryClient.invalidateQueries({ queryKey: artifactsQuery.queryKey })
      void navigate({ to: '/agents/artifacts/$artifactId', params: { artifactId: a.id } })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return null
  return (
    <section aria-label="Artifact" className="flex items-center gap-3 rounded-[10px] border px-3.5 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-foreground">Artifact</span>
        <span className="text-xs text-muted-foreground">
          {made
            ? `${made.name} · ${made.enabled ? `on · v${made.version}` : made.version ? 'off' : 'draft'}`
            : 'Customers tap through this job instead of typing'}
        </span>
      </div>
      {made ? (
        <Button asChild size="sm" variant="outline">
          <Link to="/agents/artifacts/$artifactId" params={{ artifactId: made.id }}>
            Open
          </Link>
        </Button>
      ) : (
        canEdit && (
          <Button size="sm" variant="outline" disabled={make.isPending} onClick={() => make.mutate()}>
            {make.isPending && <Spinner data-icon="inline-start" />}
            {make.isPending ? 'Drafting' : 'Make one'}
          </Button>
        )
      )}
    </section>
  )
}
