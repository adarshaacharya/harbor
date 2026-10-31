import type { AgentSummary } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { MarkdownEditor } from '@/components/markdown-editor'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { agentMemoryQuery, saveAgentMemory } from '@/lib/api'

const MAX = 4000

/**
 * What an agent remembers across chats and Autopilot runs: one short note (like a MEMORY.md) it keeps up to date
 * as it learns, and you can edit. It reads it every time.
 */
export function AgentMemory({ agent }: { agent: AgentSummary }) {
  const { data, isPending } = useQuery(agentMemoryQuery(agent.id))
  if (isPending || !data) return <Skeleton className="h-64 max-w-3xl rounded-xl" />
  return <MemoryNote key={data.text} agent={agent} saved={data.text} />
}

function MemoryNote({ agent, saved }: { agent: AgentSummary; saved: string }) {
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
