import type { InspectorFixes, Learning } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Suggestion } from '@/features/agents/sales-memory'
import { useAbility } from '@/hooks/use-ability'
import { dismissFix, inspectorFixesQuery, learningsQuery, playbooksQuery, savePlaybook } from '@/lib/api'
import { cn } from '@/lib/utils'

type Fix =
  | { kind: 'learning'; key: string; weight: number; item: Learning }
  | { kind: 'handover'; key: string; weight: number; item: InspectorFixes['handovers'][number] }
  | { kind: 'wrong'; key: string; weight: number; item: InspectorFixes['wrong'][number] }

/** Where a fix came from, as a small tag ("From 12 hand-overs"), as Manifest's suggested improvements show it. */
function SourceTag({ children, tone }: { children: string; tone?: 'warn' | 'bad' }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap',
        tone === 'bad'
          ? 'bg-destructive/10 text-destructive'
          : tone === 'warn'
            ? 'bg-warning/12 text-warning-foreground'
            : 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
}

/**
 * What to fix first (Manifest's suggested improvements): the weekly suggestions (skills, knowledge, questions nobody
 * answered), hand-overs grouped by the reason the AI gave, and skills with wrong answers waiting, ranked by how many
 * chats each touched. Each says where it came from; approving or teaching goes through versions as usual.
 */
export function SuggestedFixes({ days }: { days: 7 | 30 }) {
  const { data: learnings = [] } = useQuery(learningsQuery('proposed'))
  const { data: fixes } = useQuery(inspectorFixesQuery(days))
  const all: Fix[] = [
    ...learnings.map((item): Fix => ({ kind: 'learning', key: item.id, weight: item.count, item })),
    ...(fixes?.handovers ?? []).map((item): Fix => ({ kind: 'handover', key: item.key, weight: item.chats, item })),
    ...(fixes?.wrong ?? []).map((item): Fix => ({ kind: 'wrong', key: item.key, weight: item.chats + 0.5, item })),
  ].sort((a, b) => b.weight - a.weight)
  if (!all.length) return null
  return (
    <section aria-labelledby="suggested-fixes" className="flex flex-col gap-2.5 border-b px-4 py-5 md:px-6">
      <h2 id="suggested-fixes" className="font-semibold text-foreground">
        Suggested fixes <span className="font-normal text-muted-foreground tabular-nums">{all.length}</span>
      </h2>
      <ul aria-label="Suggested fixes" className="flex flex-col divide-y rounded-xl border">
        {all.map((f) =>
          f.kind === 'learning' ? (
            <Suggestion
              key={f.key}
              item={f.item}
              chip={
                <SourceTag>
                  {f.item.kind === 'gap'
                    ? `From ${f.item.count} ${f.item.count === 1 ? 'question' : 'questions'}`
                    : `From ${f.item.count} ${f.item.count === 1 ? 'chat' : 'chats'}`}
                </SourceTag>
              }
            />
          ) : f.kind === 'handover' ? (
            <HandoverFix key={f.key} fix={f.item} days={days} />
          ) : (
            <WrongFix key={f.key} fix={f.item} days={days} />
          ),
        )}
      </ul>
    </section>
  )
}

function Chats({ ids }: { ids: string[] }) {
  return (
    <span className="flex flex-wrap gap-x-2 text-xs text-faint-foreground">
      {ids.slice(0, 3).map((id, i) => (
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

function useDismiss(key: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => dismissFix(key),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['inspector', 'fixes'] }),
  })
}

const perWeek = (chats: number, days: number) => Math.max(1, Math.round((chats * 7) / days))

/** Hand-overs for one reason: teach the AI what to do instead (a new skill), or keep handing these over. */
function HandoverFix({ fix, days }: { fix: InspectorFixes['handovers'][number]; days: number }) {
  const queryClient = useQueryClient()
  const canDecide = useAbility().can('update', 'Workspace')
  const [teaching, setTeaching] = useState(false)
  const [words, setWords] = useState('')
  const dismiss = useDismiss(fix.key)
  const teach = useMutation({
    mutationFn: () =>
      savePlaybook({
        name: fix.reason.slice(0, 80),
        trigger: `When ${fix.reason.charAt(0).toLowerCase()}${fix.reason.slice(1)}`.slice(0, 500),
        instructions: words.trim(),
        enabled: true,
        agents: ['sales'],
        checks: [],
      }),
    onSuccess: async () => {
      toast.success('Skill added. The AI follows it from now on.')
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      await dismiss.mutateAsync()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <SourceTag tone="warn">{`From ${fix.chats} hand-overs`}</SourceTag>
            <span className="line-clamp-1 font-medium text-foreground">“{fix.reason}”</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            About {perWeek(fix.chats, days)} fewer hand-overs a week if the AI can do this
            <Chats ids={fix.conversationIds} />
          </span>
        </div>
        {canDecide && !teaching && (
          <div className="flex shrink-0 gap-1">
            <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
              Keep handing over
            </Button>
            <Button size="sm" variant="outline" onClick={() => setTeaching(true)}>
              Teach the AI
            </Button>
          </div>
        )}
      </div>
      {teaching && (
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
            autoFocus
            onChange={(e) => setWords(e.target.value)}
            className="min-h-20"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={words.trim().length < 3 || teach.isPending}>
              {teach.isPending && <Spinner data-icon="inline-start" />}
              Save as a skill
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setTeaching(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}

/** A skill whose chats were flagged and wait for a look: open the skill to fix its words. */
function WrongFix({ fix, days }: { fix: InspectorFixes['wrong'][number]; days: number }) {
  const canDecide = useAbility().can('update', 'Workspace')
  const dismiss = useDismiss(fix.key)
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <SourceTag tone="bad">{`From ${fix.chats} flagged chats`}</SourceTag>
          <span className="line-clamp-1 font-medium text-foreground">Check the words of “{fix.skill}”</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          Chats that followed it were flagged {perWeek(fix.chats, days)}× a week
          <Chats ids={fix.conversationIds} />
        </span>
      </div>
      {canDecide && (
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
            Dismiss
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/agents/skills/$skillId" params={{ skillId: fix.skillId }}>
              Open skill
            </Link>
          </Button>
        </div>
      )}
    </li>
  )
}
