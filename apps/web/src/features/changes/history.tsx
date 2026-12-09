import { type Revision, type RevisionKind, revisionFieldName } from '@harbor/shared'
import { type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { diffWordsWithSpace } from 'diff'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAgents } from '@/features/agents/use-agents'
import { restoreRevision, revisionsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Newest versions shown before "Show all". */
const FIRST = 5

/**
 * An item's saved versions: when, who (you, a teammate, the AI and who approved it, the app), what changed and why,
 * with the words that changed marked. Restore brings one back as the newest version, so Undo on its toast (or another
 * Restore) takes it back again.
 */
export function VersionHistory({
  kind,
  itemId,
  canEdit,
  refresh = [],
  format,
  wrap = (list) => list,
}: {
  kind: RevisionKind
  itemId: string
  canEdit: boolean
  /** What else shows this item, to refresh after a restore. */
  refresh?: QueryKey[]
  /** How this kind shows a setting (a routine's "When"); falls back to plain text. */
  format?: (key: string, value: unknown) => string | undefined
  /** The page's own section around the list, shown only once there is history (two versions or more). */
  wrap?: (list: ReactNode) => ReactNode
}) {
  const queryClient = useQueryClient()
  const { nameOf } = useAgents()
  const { data: versions = [] } = useQuery(revisionsQuery(kind, itemId))
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const current = versions.find((v) => v.current)

  const restore = useMutation({
    mutationFn: (v: Revision) => restoreRevision(v.id),
    onSuccess: (_, v) => {
      const back = current
      toast.success(`Brought back version ${v.version}`, {
        action: back ? { label: 'Undo', onClick: () => restore.mutate(back) } : undefined,
      })
      for (const key of [revisionsQuery(kind, itemId).queryKey, ...refresh])
        void queryClient.invalidateQueries({ queryKey: key })
    },
    onError: (err) => toast.error(err.message),
  })

  if (versions.length < 2) return null
  const show = (key: string, value: unknown) => format?.(key, value) ?? plain(value)
  const who = (v: Revision) =>
    v.actor === 'owner'
      ? (v.userName ?? 'A teammate')
      : v.actor === 'ai'
        ? `${v.agentKey === 'mcp' ? 'Your AI app' : v.agentKey === 'learning' ? 'AI learning' : v.agentKey ? nameOf(v.agentKey) : 'AI'}${v.userName ? `, approved by ${v.userName}` : ''}`
        : 'The app'
  const what = (v: Revision) =>
    v.source === 'create'
      ? 'made it'
      : v.source === 'delete'
        ? 'deleted it'
        : v.source === 'restore'
          ? (v.reason?.replace(/^Brought back/, 'brought back') ?? 'brought back an earlier version')
          : `changed ${[...new Set(v.changedKeys.map(revisionFieldName))].join(', ').toLowerCase()}`

  return wrap(
    <ul className="divide-y rounded-xl border text-[13px]">
      {(all ? versions : versions.slice(0, FIRST)).map((v, i) => {
        const before = versions[i + 1]
        const expandable = Boolean(before && v.changedKeys.length) || Boolean(v.reason && v.source !== 'restore')
        return (
          <li key={v.id}>
            <div className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpen(open === v.id ? null : v.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-start disabled:cursor-default"
                aria-expanded={open === v.id}
              >
                <ChevronDown
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform',
                    open === v.id && 'rotate-180',
                    !expandable && 'invisible',
                  )}
                />
                <span className="truncate">
                  {v.current ? 'Now' : formatDistanceToNowStrict(new Date(v.createdAt), { addSuffix: true })}
                  <span className="text-muted-foreground">
                    {' · '}
                    {v.source === 'baseline' ? 'As it was when history began' : `${who(v)} ${what(v)}`}
                  </span>
                </span>
              </button>
              {canEdit && !v.current && v.source !== 'delete' && (
                <Button size="xs" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate(v)}>
                  <RotateCcw data-icon="inline-start" />
                  Restore
                </Button>
              )}
            </div>
            {open === v.id && (
              <div className="flex flex-col gap-2 border-t bg-muted/40 px-3 py-2.5 text-xs">
                {v.reason && v.source !== 'restore' && <p className="text-muted-foreground">Why: {v.reason}</p>}
                {before &&
                  v.changedKeys.map((key) => (
                    <div key={key} className="flex flex-col gap-0.5">
                      <span className="font-medium">{revisionFieldName(key)}</span>
                      <Change before={show(key, before.snapshot[key])} after={show(key, v.snapshot[key])} />
                    </div>
                  ))}
              </div>
            )}
          </li>
        )
      })}
      {!all && versions.length > FIRST && (
        <li>
          <button
            type="button"
            onClick={() => setAll(true)}
            className="w-full px-3 py-2 text-start text-xs text-muted-foreground hover:text-foreground"
          >
            Show all {versions.length}
          </button>
        </li>
      )}
    </ul>,
  )
}

/** Removed words in red, added in green; short values as before → after. */
function Change({ before, after }: { before: string; after: string }) {
  if (before.length < 40 && after.length < 40)
    return (
      <span>
        <del className="text-muted-foreground">{before}</del> → {after}
      </span>
    )
  return (
    <p className="whitespace-pre-wrap leading-relaxed">
      {diffWordsWithSpace(before, after).map((part, i) =>
        part.removed ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <del key={i} className="rounded-sm bg-destructive/10 text-destructive line-through decoration-destructive/60">
            {part.value}
          </del>
        ) : part.added ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <ins key={i} className="rounded-sm bg-success/15 text-success no-underline">
            {part.value}
          </ins>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed for this text
          <span key={i}>{part.value}</span>
        ),
      )}
    </p>
  )
}

/** A setting as plain words: on/off, lists joined, anything else as its JSON. */
function plain(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value.join(', ') || '—'
  return JSON.stringify(value, null, 1)
}
