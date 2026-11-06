import type { AgentSummary } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { useState } from 'react'
import { toast } from 'sonner'
import { MarkdownEditor } from '@/components/markdown-editor'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { agentMemoryQuery, saveAgentMemory, undoMemoryTidy } from '@/lib/api'

const MAX = 4000

/**
 * What an agent remembers across chats and routine runs: one short note (like a MEMORY.md) it keeps up to date
 * as it learns, and you can edit. It reads it every time.
 */
export function AgentMemory({ agent }: { agent: AgentSummary }) {
  const { data, isPending } = useQuery(agentMemoryQuery(agent.id))
  if (isPending || !data) return <Skeleton className="h-64 max-w-3xl rounded-xl" />
  return <MemoryNote key={data.text} agent={agent} saved={data.text} tidied={data.tidied} />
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
    <section className="flex max-w-3xl flex-col gap-3">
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
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setText(saved)
                setResets((n) => n + 1)
              }}
            >
              Discard
            </Button>
            <Button disabled={!dirty || save.isPending || text.length > MAX} onClick={() => save.mutate()}>
              Save
            </Button>
          </span>
        )}
      </div>
    </section>
  )
}
