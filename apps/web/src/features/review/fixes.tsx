import type { InspectorFixes, InspectorFlag, Learning, TestChat } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronLeft } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { SuggestionBody, SuggestionQuickActions } from '@/features/agents/sales-memory'
import { useAbility } from '@/hooks/use-ability'
import {
  dismissFix,
  inspectorFixesQuery,
  inspectorQuery,
  learningsQuery,
  playbooksQuery,
  savePlaybook,
  testChatsQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { FlagDetail, useVerdict } from './chats'
import { DeleteTest, RunTest, TestFields } from './tests'

/** What to fix is read over the last week, like the badge on Review. */
const DAYS = 7

type Tag = 'Question' | 'Skill' | 'Knowledge' | 'Chat' | 'Test'
type Fix = { key: string; tag: Tag; title: string } & (
  | { kind: 'learning'; item: Learning }
  | { kind: 'handover'; item: InspectorFixes['handovers'][number] }
  | { kind: 'wrong'; item: InspectorFixes['wrong'][number] }
  | { kind: 'chat'; item: InspectorFlag }
  | { kind: 'test'; item: TestChat }
)

/**
 * Everything waiting on the owner, in one list (Manifest's suggested improvements and Auditor, Intercom's to-do):
 * the weekly suggestions, hand-overs grouped by the AI's reason and skills with flagged chats, ranked by how many chats
 * each touched; then flagged chats nobody has looked at; then failing tests.
 */
export function useToFix() {
  const { data: learnings } = useQuery(learningsQuery('proposed'))
  const { data: fixes } = useQuery(inspectorFixesQuery(DAYS))
  const { data: report } = useQuery(inspectorQuery(DAYS))
  const { data: tests } = useQuery(testChatsQuery)
  const ranked = [
    ...(learnings ?? []).map((item) => ({ weight: item.count, fix: fromLearning(item) })),
    ...(fixes?.handovers ?? []).map((item) => ({
      weight: item.chats,
      fix: { kind: 'handover', key: item.key, tag: 'Skill', title: item.reason, item } satisfies Fix,
    })),
    ...(fixes?.wrong ?? []).map((item) => ({
      weight: item.chats + 0.5,
      fix: { kind: 'wrong', key: item.key, tag: 'Skill', title: `Check “${item.skill}”`, item } satisfies Fix,
    })),
  ].sort((a, b) => b.weight - a.weight)
  const items: Fix[] = [
    ...ranked.map((r) => r.fix),
    ...(report?.flags ?? [])
      .filter((f) => !f.verdict)
      .map(
        (item): Fix => ({
          kind: 'chat',
          key: `chat:${item.id}`,
          tag: 'Chat',
          title: item.summary || 'Something looked off',
          item,
        }),
      ),
    ...(tests ?? [])
      .filter((t) => t.last && !t.last.passed)
      .sort((a, b) => Number(b.safety) - Number(a.safety))
      .map((item): Fix => ({ kind: 'test', key: `test:${item.id}`, tag: 'Test', title: item.name, item })),
  ]
  return { items, loading: !learnings || !fixes || !report || !tests }
}

const fromLearning = (item: Learning): Fix => ({
  kind: 'learning',
  key: item.id,
  tag: item.kind === 'gap' ? 'Question' : item.kind === 'knowledge' ? 'Knowledge' : 'Skill',
  title: item.kind === 'gap' ? item.content : item.title,
  item,
})

export function ToFixTab() {
  const { items, loading } = useToFix()
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  if (loading) return <Skeleton className="mx-4 mt-4 h-60 rounded-xl md:mx-6" />
  if (!items.length)
    return <p className="px-4 py-16 text-center text-muted-foreground md:px-6">All good. Nothing to fix.</p>
  // Wide screens show the first one beside the list; narrow ones show the list until a line is opened.
  const chosen = items.find((f) => f.key === open)
  const selected = chosen ?? items[0]
  // Answer and Teach open the line and put the cursor in its answer box.
  const show = (key: string, withFocus = false) => {
    setOpen(key)
    if (withFocus)
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-fix="${CSS.escape(key)}"]`)
          ?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')
          ?.focus(),
      )
  }
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
      <ul
        aria-label="To fix"
        className={cn('border-e max-lg:border-e-0 lg:overflow-y-auto', chosen && 'max-lg:hidden')}
      >
        {items.map((f) => (
          <li key={f.key} className="border-b">
            <div
              className={cn(
                'flex items-center gap-2 px-4 py-2 transition-colors hover:bg-accent/40 md:px-6 lg:ps-6 lg:pe-3',
                selected.key === f.key && 'lg:bg-muted/60 lg:shadow-[inset_2px_0_0_var(--foreground)]',
              )}
            >
              <button
                type="button"
                onClick={() => show(f.key)}
                aria-current={selected.key === f.key ? 'true' : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 py-1 text-start"
              >
                <TagChip tag={f.tag} />
                <span className="truncate text-foreground">{f.title}</span>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <FixActions fix={f} editing={editing === f.key} onOpen={() => show(f.key, true)} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <FixDetail
        key={selected.key}
        fix={selected}
        className={cn(!chosen && 'max-lg:hidden')}
        editing={editing === selected.key}
        onEditing={(on) => setEditing(on ? selected.key : null)}
        onBack={() => setOpen(null)}
      />
    </div>
  )
}

function TagChip({ tag }: { tag: Tag }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium',
        tag === 'Chat' || tag === 'Test' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground',
      )}
    >
      {tag}
    </span>
  )
}

/** A line's own actions: approve or dismiss, answer a question, teach the AI, mark a chat, or rerun a test. */
function FixActions({ fix, editing, onOpen }: { fix: Fix; editing: boolean; onOpen?: () => void }) {
  const ability = useAbility()
  if (fix.kind === 'chat') return ability.can('update', 'Conversation') ? <ChatActions flag={fix.item} /> : null
  if (!ability.can('update', 'Workspace')) return null
  switch (fix.kind) {
    case 'learning':
      if (fix.item.kind === 'gap')
        return (
          onOpen && (
            <Button size="sm" variant="outline" onClick={onOpen}>
              Answer
            </Button>
          )
        )
      return editing ? null : <SuggestionQuickActions item={fix.item} />
    case 'handover':
      return (
        <>
          <DismissFix fixKey={fix.key} />
          {onOpen && (
            <Button size="sm" variant="outline" onClick={onOpen}>
              Teach
            </Button>
          )}
        </>
      )
    case 'wrong':
      return (
        <>
          <DismissFix fixKey={fix.key} />
          <Button size="sm" variant="outline" asChild>
            <Link to="/agents/skills/$skillId" params={{ skillId: fix.item.skillId }}>
              Open skill
            </Link>
          </Button>
        </>
      )
    case 'test':
      return <RunTest test={fix.item} />
  }
}

function DismissFix({ fixKey }: { fixKey: string }) {
  const queryClient = useQueryClient()
  const dismiss = useMutation({
    mutationFn: () => dismissFix(fixKey),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['inspector', 'fixes'] }),
    onError: (err) => toast.error(err.message),
  })
  return (
    <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
      Dismiss
    </Button>
  )
}

function ChatActions({ flag }: { flag: InspectorFlag }) {
  const verdict = useVerdict(flag)
  return (
    <>
      <Button size="sm" variant="ghost" disabled={verdict.isPending} onClick={() => verdict.mutate('wrong')}>
        Dismiss
      </Button>
      <Button size="sm" variant="outline" disabled={verdict.isPending} onClick={() => verdict.mutate('done')}>
        Done
      </Button>
    </>
  )
}

/** The line opened: where it came from, the chats behind it, and what fixing it takes. */
function FixDetail({
  fix,
  className,
  editing,
  onEditing,
  onBack,
}: {
  fix: Fix
  className?: string
  editing: boolean
  onEditing: (on: boolean) => void
  onBack: () => void
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      data-fix={fix.key}
      className={cn('flex min-w-0 flex-col gap-4 px-4 py-4 md:px-6 lg:overflow-y-auto', className)}
    >
      <button
        type="button"
        onClick={onBack}
        className="-ms-1 flex w-fit items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground lg:hidden"
      >
        <ChevronLeft className="size-3.5" />
        To fix
      </button>
      <header className="flex flex-col gap-1.5">
        <span className="flex items-center gap-2">
          <TagChip tag={fix.tag} />
          <Source fix={fix} />
        </span>
        <h2 id={id} className="font-semibold text-foreground">
          {fix.title}
        </h2>
        {fix.kind === 'learning' && fix.item.reason && <p className="text-muted-foreground">{fix.item.reason}</p>}
        <Chats fix={fix} />
      </header>
      <div className="flex items-center gap-1 lg:hidden">
        <FixActions fix={fix} editing={editing} />
      </div>
      {fix.kind === 'learning' && <SuggestionBody item={fix.item} editing={editing} onEditing={onEditing} />}
      {fix.kind === 'handover' && <Teach fix={fix.item} />}
      {fix.kind === 'chat' && <FlagDetail flag={fix.item} />}
      {fix.kind === 'test' && <TestDetail test={fix.item} />}
    </section>
  )
}

/** One quiet line on where it came from. */
function Source({ fix }: { fix: Fix }): ReactNode {
  const text =
    fix.kind === 'learning'
      ? fix.item.count > 1
        ? fix.item.kind === 'gap'
          ? `Asked ${fix.item.count}×`
          : `From ${fix.item.count} chats`
        : null
      : fix.kind === 'handover'
        ? `From ${fix.item.chats} hand-overs`
        : fix.kind === 'wrong'
          ? `From ${fix.item.chats} flagged chats`
          : fix.kind === 'chat'
            ? [
                fix.item.customer ?? 'A customer',
                fix.item.channel,
                fix.item.score !== null ? `scored ${fix.item.score} of 5` : null,
                formatDistanceToNowStrict(new Date(fix.item.at), { addSuffix: true }),
              ]
                .filter(Boolean)
                .join(' · ')
            : fix.item.safety
              ? 'Must pass'
              : null
  return text && <span className="text-xs text-muted-foreground">{text}</span>
}

/** Links to the chats behind it. */
function Chats({ fix }: { fix: Fix }) {
  if (fix.kind === 'test') return null
  if (fix.kind === 'chat')
    return (
      <Link
        to="/inbox/$conversationId"
        params={{ conversationId: fix.item.conversationId }}
        className="w-fit text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        Open chat
      </Link>
    )
  const ids = fix.item.conversationIds.slice(0, 3)
  if (!ids.length) return null
  return (
    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
      {ids.map((id, i) => (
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
  )
}

/** Hand-overs for one reason: say what the AI should do instead, and it becomes a skill. */
function Teach({ fix }: { fix: InspectorFixes['handovers'][number] }) {
  const queryClient = useQueryClient()
  const canDecide = useAbility().can('update', 'Workspace')
  const [words, setWords] = useState('')
  const teach = useMutation({
    mutationFn: async () => {
      await savePlaybook({
        name: fix.reason.slice(0, 80),
        trigger: `When ${fix.reason.charAt(0).toLowerCase()}${fix.reason.slice(1)}`.slice(0, 500),
        instructions: words.trim(),
        enabled: true,
        agents: ['sales'],
        checks: [],
      })
      await dismissFix(fix.key)
    },
    onSuccess: () => {
      toast.success('Skill added. The AI follows it from now on.')
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: ['inspector', 'fixes'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!canDecide) return null
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (words.trim().length >= 3) teach.mutate()
      }}
    >
      <Textarea
        aria-label="What should the AI do?"
        placeholder="What should the AI do in these chats?"
        value={words}
        onChange={(e) => setWords(e.target.value)}
        className="min-h-24"
      />
      <Button type="submit" size="sm" className="self-start" disabled={words.trim().length < 3 || teach.isPending}>
        {teach.isPending && <Spinner data-icon="inline-start" />}
        Save as a skill
      </Button>
    </form>
  )
}

function TestDetail({ test }: { test: TestChat }) {
  const canEdit = useAbility().can('update', 'Workspace')
  return (
    <>
      <TestFields test={test} />
      {canEdit && (
        <div className="-ms-2.5">
          <DeleteTest test={test} />
        </div>
      )}
    </>
  )
}
