import type { AgentSummary } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { useState } from 'react'
import { toast } from 'sonner'
import { MarkdownEditor } from '@/components/markdown-editor'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { agentMemoryQuery, decideMemoryLine, saveAgentMemory, undoMemoryTidy } from '@/lib/api'

const MAX = 4000

/**
 * What an agent remembers across chats and routine runs: one short note (like a MEMORY.md) it keeps up to date
 * as it learns, and you can edit. It reads it every time.
 */
export function AgentMemory({ agent }: { agent: AgentSummary }) {
  const { data, isPending } = useQuery(agentMemoryQuery(agent.id))
  if (isPending || !data) return <Skeleton className="h-64 max-w-3xl rounded-xl" />
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {data.pending.length > 0 && <Waiting agent={agent} lines={data.pending} />}
      <MemoryNote key={data.text} agent={agent} saved={data.text} tidied={data.tidied} />
    </div>
  )
}

type Line = { id: string; text: string; heading: string | null; at: string }

/**
 * What it wrote after reading a customer's or an outside service's words: held here until you keep it, so nobody's
 * message can plant something in its memory.
 */
function Waiting({ agent, lines }: { agent: AgentSummary; lines: Line[] }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const decide = useMutation({
    mutationFn: ({ id, keep }: { id: string; keep: boolean }) => decideMemoryLine(agent.id, id, keep),
    onSuccess: (_, { keep }) => {
      toast.success(keep ? 'Kept' : 'Dropped')
      void queryClient.invalidateQueries({ queryKey: agentMemoryQuery(agent.id).queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <section aria-labelledby="memory-waiting" className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 id="memory-waiting" className="font-semibold text-foreground">
          Waiting for your OK · {lines.length}
        </h3>
        <p className="text-muted-foreground">It learned these after reading a customer’s words.</p>
      </div>
      <ul className="divide-y rounded-lg border">
        {lines.map((line) => (
          <li key={line.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="text-foreground">{line.text}</p>
              <p className="text-xs text-muted-foreground">{[line.heading, line.at].filter(Boolean).join(' · ')}</p>
            </div>
            {canEdit && (
              <span className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: line.id, keep: true })}
                >
                  Keep
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: line.id, keep: false })}
                >
                  Drop
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

type Tidied = { at: string; merged: number; removed: number }

/** "Tidied 2 hours ago · 3 merged, 2 removed": what the AI folded or dropped, by kind, leaving out what's 0. */
function tidiedLine(t: Tidied) {
  const parts = [t.merged && `${t.merged} merged`, t.removed && `${t.removed} removed`].filter(Boolean)
  return `Tidied ${formatDistanceToNowStrict(new Date(t.at), { addSuffix: true })}${parts.length ? ` · ${parts.join(', ')}` : ''}`
}

function MemoryNote({ agent, saved, tidied }: { agent: AgentSummary; saved: string; tidied: Tidied | null }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [text, setText] = useState(saved)
  // Bumped on Discard so the editor reloads the saved note.
  const [resets, setResets] = useState(0)
  const dirty = text.trim() !== saved.trim()
  const save = useMutation({
    mutationFn: () => saveAgentMemory(agent.id, text),
    onSuccess: () => {
      toast.success('Saved. It reads this every time.')
      void queryClient.invalidateQueries({ queryKey: agentMemoryQuery(agent.id).queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  const undo = useMutation({
    mutationFn: () => undoMemoryTidy(agent.id),
    onSuccess: () => {
      toast.success('Put back as it was')
      void queryClient.invalidateQueries({ queryKey: agentMemoryQuery(agent.id).queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">Memory</h3>
        <p className="text-muted-foreground">What it remembers between chats and jobs. Edit anything.</p>
      </div>
      <MarkdownEditor
        key={resets}
        value={text}
        onChange={setText}
        minRows={12}
        headings
        disabled={!canEdit}
        placeholder="Nothing yet. It adds things here as it learns, or write your own: who your suppliers are, how you like reports…"
      />
      <div className="flex items-center gap-2">
        {tidied && !dirty && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {tidiedLine(tidied)}
            {canEdit && (
              <>
                {' ·'}
                <button
                  type="button"
                  disabled={undo.isPending}
                  onClick={() => undo.mutate()}
                  className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
                >
                  Undo
                </button>
              </>
            )}
          </span>
        )}
        {/* Only near the limit. */}
        {text.length > MAX * 0.8 && (
          <span
            className={text.length > MAX ? 'text-xs text-destructive' : 'text-xs text-muted-foreground tabular-nums'}
          >
            {text.length.toLocaleString()} / {MAX.toLocaleString()}
          </span>
        )}
        {canEdit && (
          <span className="ms-auto flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setText(saved)
                setResets((n) => n + 1)
              }}
            >
              Discard
            </Button>
            <Button size="sm" disabled={!dirty || save.isPending || text.length > MAX} onClick={() => save.mutate()}>
              Save
            </Button>
          </span>
        )}
      </div>
    </section>
  )
}
