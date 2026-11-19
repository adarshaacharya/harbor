import type { Post, PostAccount } from '@omni/shared'
import { format, isBefore } from 'date-fns'
import { Heart, MessageCircle, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { whenLabel } from './composer'
import { AccountMarks, at, firstLine, isIdea, type PostFilter, StatusChip, Thumb, totals } from './parts'

const FILTERS: { key: PostFilter; label: string; match: (p: Post) => boolean }[] = [
  { key: 'approval', label: 'Needs your OK', match: (p) => p.status === 'approval' },
  { key: 'upcoming', label: 'Coming up', match: (p) => p.status === 'scheduled' || p.status === 'publishing' },
  { key: 'drafts', label: 'Drafts and ideas', match: (p) => p.status === 'draft' },
  { key: 'posted', label: 'Posted', match: (p) => p.status === 'posted' },
  { key: 'failed', label: 'Failed', match: (p) => p.status === 'failed' },
]

const time = (p: Post) => at(p)?.getTime() ?? 0

/** The filter to start on: what needs the owner first, else what's coming. */
export function defaultFilter(posts: Post[]): PostFilter {
  if (posts.some((p) => p.status === 'approval')) return 'approval'
  if (posts.some((p) => p.status === 'failed')) return 'failed'
  return 'upcoming'
}

/** Every post, one group at a time: the filters show how many each holds. */
export function PostsList({
  posts,
  accounts,
  filter,
  onFilter,
  onOpen,
}: {
  posts: Post[]
  accounts: PostAccount[]
  filter: PostFilter
  onFilter: (f: PostFilter) => void
  onOpen: (id: string) => void
}) {
  const current = FILTERS.find((f) => f.key === filter) ?? (FILTERS[1] as (typeof FILTERS)[number])
  const shown = posts
    .filter(current.match)
    .sort((a, b) => (filter === 'upcoming' || filter === 'approval' ? time(a) - time(b) : time(b) - time(a)))

  return (
    <div className="flex flex-col gap-3 px-4 pt-1 pb-8 md:px-6">
      <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => {
          const count = posts.filter(f.match).length
          if (!count && f.key === 'failed') return null
          const on = f.key === current.key
          return (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onFilter(f.key)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors',
                on
                  ? 'border-foreground bg-foreground text-background'
                  : 'text-muted-foreground hover:border-foreground/25 hover:text-foreground',
                !on && f.key === 'failed' && 'text-destructive',
              )}
            >
              {f.label}
              <span className={cn('tabular-nums', on ? 'opacity-70' : 'text-muted-foreground')}>{count}</span>
            </button>
          )
        })}
      </div>
      {shown.length ? (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {shown.map((p) => (
            <PostRow key={p.id} post={p} accounts={accounts} onOpen={onOpen} />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
          {current.key === 'approval' ? 'Nothing waiting for you' : 'Nothing here yet'}
        </p>
      )}
    </div>
  )
}

export function PostRow({
  post,
  accounts,
  onOpen,
}: {
  post: Post
  accounts: PostAccount[]
  onOpen: (id: string) => void
}) {
  const when = at(post)
  const missed = post.status === 'approval' && when && isBefore(when, new Date())
  const t = totals(post)
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(post.id)}
        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-accent/50"
      >
        <Thumb post={post} className="size-11" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-foreground">{firstLine(post)}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <AccountMarks post={post} accounts={accounts} />
            {post.source === 'ai' && (
              <span className="flex shrink-0 items-center gap-1 text-ai">
                <Sparkles className="size-3" />
                AI
              </span>
            )}
            {(post.status === 'approval' || isIdea(post)) && post.note && <span className="truncate">{post.note}</span>}
            {post.status === 'failed' && (
              <span className="truncate text-destructive">
                {post.results.find((r) => r.error)?.error ?? 'Didn’t go out'}
              </span>
            )}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums @min-[560px]/posts:block">
          {missed
            ? 'Time passed'
            : when
              ? post.status === 'posted'
                ? format(when, 'd MMM')
                : whenLabel(when)
              : post.status === 'approval'
                ? 'When you approve'
                : ''}
        </span>
        <span className="flex w-28 shrink-0 justify-end">
          {post.status === 'posted' ? (
            <span className="flex items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
              <span className="flex items-center gap-1">
                <Heart className="size-3.5" />
                {t.likes}
              </span>
              <span className="flex items-center gap-1">
                <MessageCircle className="size-3.5" />
                {t.comments}
              </span>
            </span>
          ) : (
            <StatusChip post={post} />
          )}
        </span>
      </button>
    </li>
  )
}
