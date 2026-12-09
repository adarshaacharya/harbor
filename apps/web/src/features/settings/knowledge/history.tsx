import type { KnowledgeVersion } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { knowledgeVersionsQuery, restoreKnowledge } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * A knowledge entry's earlier versions: when, what changed, and a Restore that brings one back (saved as the newest
 * version, so a restore can be undone too). Like a skill's history.
 */
export function KnowledgeHistory({ sourceId, onRestored }: { sourceId: string; onRestored?: () => void }) {
  const queryClient = useQueryClient()
  const { data: versions = [] } = useQuery(knowledgeVersionsQuery(sourceId))
  const [open, setOpen] = useState<string | null>(null)
  const restore = useMutation({
    mutationFn: (v: KnowledgeVersion) => restoreKnowledge(sourceId, v.id),
    onSuccess: () => {
      toast.success('Restored. The AI uses it from the next message.')
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onRestored?.()
    },
    onError: (err) => toast.error(err.message),
  })
  if (versions.length < 2) return null
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">History</h3>
      <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border text-[13px]">
        {versions.map((v, i) => {
          const before = versions[i + 1]
          const changed = before
            ? [v.title !== before.title && 'title', v.content !== before.content && 'text'].filter(Boolean)
            : []
          return (
            <li key={v.id}>
              <div className="flex items-center gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(open === v.id ? null : v.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-start"
                  aria-expanded={open === v.id}
                >
                  <ChevronDown
                    className={cn('size-3.5 shrink-0 transition-transform', open === v.id && 'rotate-180')}
                  />
                  <span className="truncate">
                    {v.current ? 'Now' : formatDistanceToNowStrict(new Date(v.createdAt), { addSuffix: true })}
                    <span className="text-muted-foreground">
                      {changed.length ? ` · changed ${changed.join(', ')}` : before ? '' : ' · first version'}
                    </span>
                  </span>
                </button>
                {!v.current && (
                  <Button size="xs" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate(v)}>
                    <RotateCcw data-icon="inline-start" />
                    Restore
                  </Button>
                )}
              </div>
              {open === v.id && (
                <div className="flex flex-col gap-1 border-t bg-muted/40 px-3 py-2 text-xs">
                  {v.title !== versions[0]?.title && <span className="font-medium">{v.title}</span>}
                  <p className="whitespace-pre-wrap leading-relaxed">{v.content}</p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
