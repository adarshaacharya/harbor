import type { PlaybookVersion } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { playbooksQuery, playbookVersionsQuery, restorePlaybook } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * A skill's earlier versions: when, who (you or the AI's learning), how often the AI followed it, and a Restore
 * that brings it back (saved as the newest version, so a restore can be undone too).
 */
export function SkillHistory({
  playbookId,
  canEdit,
  onRestored,
}: {
  playbookId: string
  canEdit: boolean
  /** In the editor: close it, since its fields hold the old words. */
  onRestored?: () => void
}) {
  const queryClient = useQueryClient()
  const { data: versions = [] } = useQuery(playbookVersionsQuery(playbookId))
  const [open, setOpen] = useState<string | null>(null)
  const restore = useMutation({
    mutationFn: (v: PlaybookVersion) => restorePlaybook(playbookId, v.id),
    onSuccess: () => {
      toast.success('Restored. The AI uses it from the next message.')
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onRestored?.()
    },
    onError: (err) => toast.error(err.message),
  })
  if (versions.length < 2) return null
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">History</h3>
      <ul className="divide-y rounded-lg border text-[13px]">
        {versions.map((v, i) => {
          const before = versions[i + 1]
          const changed = before
            ? [
                v.name !== before.name && 'name',
                v.trigger !== before.trigger && 'when',
                v.instructions !== before.instructions && 'steps',
              ].filter(Boolean)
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
                    <span className="me-1.5 font-mono text-[11px] text-foreground">v{v.version}</span>
                    {v.current ? 'In use' : formatDistanceToNowStrict(new Date(v.createdAt), { addSuffix: true })}
                    <span className="text-muted-foreground">
                      {v.by ? ` · ${v.by}` : v.source === 'ai' ? ' · learned by the AI' : ''}
                      {v.reason ? ` · ${v.reason}` : ''}
                      {changed.length ? ` · changed ${changed.join(', ')}` : before ? '' : ' · first version'}
                    </span>
                  </span>
                </button>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {v.runs
                    ? [
                        v.checked ? `${Math.round((v.right / v.checked) * 100)}% right` : '',
                        `followed ${v.runs}×`,
                        v.bought ? `${v.bought} bought` : '',
                        v.handedOver ? `${v.handedOver} to a person` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : ''}
                </span>
                {canEdit && !v.current && (
                  <Button size="xs" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate(v)}>
                    <RotateCcw data-icon="inline-start" />
                    Restore
                  </Button>
                )}
              </div>
              {open === v.id && (
                <div className="flex flex-col gap-1 border-t bg-muted/40 px-3 py-2 text-xs">
                  {v.name !== versions[0]?.name && <span className="font-medium">{v.name}</span>}
                  <span className="text-muted-foreground">When: {v.trigger}</span>
                  <p className="whitespace-pre-wrap leading-relaxed">{v.instructions}</p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
